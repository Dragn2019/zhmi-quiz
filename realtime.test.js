import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';

// Use the production HTTP + WS entry point and independent sessions, including after a restart.
async function fixture(t) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const dir = mkdtempSync('.test-rooms-');
  const url = 'http://127.0.0.1:' + port;
  const peers = [];
  let proc;
  async function stop() {
    for (const p of peers) p.socket?.terminate();
    if (proc && proc.exitCode === null && !proc.signalCode) {
      const done = once(proc, 'exit');
      proc.kill();
      await done;
    }
  }
  t.after(async () => {
    await stop();
    rmSync(dir, {recursive: true, force: true});
  });
  async function run() {
    proc = spawn(process.execPath, ['server.js'], {
      env: {...process.env, NODE_ENV:'test', QUIZ_PACK:'', BLUFF_PACK:'', WHO_PACK:'', SPICY_PACK:'', DARE_PACK:'', PORT: String(port), HOST_PIN: '1234', DATA_DIR: dir, PUBLIC_ORIGIN: url},
      stdio: ['ignore', 'ignore', 'inherit']
    });
    for (let i = 0; i < 100; i++) {
      if (proc.exitCode !== null) throw Error('Test server exited during startup');
      try {
        await fetch(url);
        return;
      } catch {
        await sleep(40);
      }
    }
    throw Error('Test server did not start');
  }
  class Peer {
    get id() { return this.state.me; }
    get game() { return this.state.g; }
    score(id) { return this.state.people.find(p => p.id === id).score; }
    async connect() {
      const ws = this.socket = new WebSocket(url.replace('http:', 'ws:') + '/ws', {origin: url});
      ws.on('message', data => {
        const msg = JSON.parse(data);
        if (msg.type === 'state') {
          this.state = msg;
          ws.emit('update');
        }
        if (msg.type === 'error') ws.emit('denied', msg.message);
      });
      await once(ws, 'open');
    }
    send(type, fields) {
      this.socket.send(JSON.stringify({type, step: this.state?.step, ...fields}));
    }
    async denied(type, fields) {
      const wait = once(this.socket, 'denied', {signal: AbortSignal.timeout(3000)});
      this.send(type, fields);
      assert.ok((await wait)[0]);
    }
    async wait(matches) {
      const signal = AbortSignal.timeout(3000);
      while (!this.state || !matches(this.state)) await once(this.socket, 'update', {signal});
    }
  }
  async function peer() {
    const p = new Peer();
    await p.connect();
    peers.push(p);
    return p;
  }
  async function restart() {
    await stop();
    await run();
    for (const p of peers) {
      const {code, token, me} = p.state;
      p.state = null;
      await p.connect();
      p.send('resume', {code, token});
      await p.wait(s => s.me === me);
    }
  }
  await run();
  return {url, peer, restart, all: predicate => Promise.all(peers.map(p => p.wait(predicate)))};
}

test('real rooms: role transfer, competing buzzers, restart, secret wagers and answers', async t => {
  const {url, peer, restart, all} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  for (const path of ['/questions.json', '/server.js']) {
    const res = await fetch(url + path);
    assert.doesNotMatch(await res.text(), /QUIZ_PACK|HOST_PIN/);
  }
  const a = await peer();
  const settings = {name: 'Player A', avatar: 0, limit: 1};
  await a.denied('create', {...settings, pin: '4321'});
  a.send('create', {...settings, pin: '1234'});
  await a.wait(s => !!s.code);
  const {code} = a.state;
  assert.match(await (await fetch(url + '/qr/' + code)).text(), /<svg/);
  const h = await peer();
  h.send('join', {name: 'Player B', avatar: 1, code});
  await all(s => s.people.length === 2);
  const b = await peer();
  await b.denied('resume', {code, token: 'invalid'});
  await b.denied('join', {name: 'Player C', avatar: 2, code});
  a.send('limit', {limit: 8});
  await a.wait(s => s.limit === 8);
  b.send('join', {name: 'Player C', avatar: 2, code});
  await all(s => s.people.length === 3);
  assert.ok(!JSON.stringify(b.state).includes(a.state.token));
  a.send('transfer', {id: h.id});
  await all(s => s.host === h.id);
  await a.denied('start', {id: a.id});
  h.send('start', {id: a.id});
  await phase('board');
  await b.denied('pick', {row: 0, col: 0});
  a.send('pick', {row: 0, col: 0});
  await phase('read');
  const answer = h.game.current.a;
  assert.ok(answer);
  for (const p of [a, b]) assert.ok(!JSON.stringify(p.state).includes(answer));
  await b.denied('buzz');
  h.send('open');
  await phase('open');
  const buzzStep = h.state.step;

  // Arrival order is deliberately unspecified. Everyone must see exactly one respondent.
  a.send('buzz');
  b.send('buzz');
  await phase('answer');
  const [first, second] = h.game.current.player === a.id ? [a, b] : [b, a];
  for (const p of [h, a, b]) assert.equal(p.game.current.player, first.id);
  h.send('grade', {correct: false});
  await phase('open');
  assert.equal(first.score(first.id), -100);
  // A delayed packet from the first buzz window must not claim the reopened one.
  await second.denied('buzz', {step: buzzStep});
  await first.denied('buzz');
  second.send('buzz');
  await phase('answer');
  assert.equal(h.game.current.player, second.id);
  h.send('grade', {correct: true});
  await phase('reveal');
  assert.equal(second.game.current.a, answer);
  h.send('undo');
  await phase('answer');
  assert.equal(second.score(second.id), 0);
  h.send('grade', {correct: true});
  await phase('reveal');
  h.send('next');
  await phase('board');
  second.send('pick', {row: 1, col: 3});
  await phase('cat');
  second.send('give', {id: first.id});
  await phase('price');

  await restart();
  await all(s => s.people.every(p => p.online));
  assert.equal(first.game.phase, 'price');
  assert.equal(first.game.current.q, null);
  assert.equal(first.state.host, h.id);
  assert.equal(h.score(second.id), 100);
  first.send('price', {amount: 500});
  await phase('answer');
  h.send('grade', {correct: true});
  await phase('reveal');
  assert.equal(second.score(first.id), 400);
  h.send('next');
  await phase('board');
  h.send('advance');
  await all(s => s.g.round === 1);
  h.send('advance');
  await phase('bet');
  assert.equal(first.game.final.q, null);
  first.send('bet', {amount: 187});
  second.send('bet', {amount: 39});
  await all(s => s.g.final.entries.every(e => e.betSent));
  assert.ok(h.game.final.entries.every(e => e.bet === null));
  assert.equal(first.game.final.entries.find(e => e.id === second.id).bet, null);
  h.send('write');
  await phase('write');
  first.send('submit', {text: 'Answer A'});
  second.send('submit', {text: 'Answer B'});
  await all(s => s.g.final.entries.every(e => e.answerSent));
  assert.ok(!JSON.stringify(first.state).includes('Answer B'));
  assert.ok(!JSON.stringify(h.state).includes('Answer A'));
  h.send('judge');
  await phase('judge');
  assert.equal(h.game.final.entries.find(e => e.id === first.id).answer, 'Answer A');
  assert.equal(second.game.final.a, null);
  for (const p of [first, second]) {
    h.send('mark', {id: p.id, correct: p === first});
    await h.wait(s => s.g.final.entries.find(e => e.id === p.id).correct !== null);
  }
  h.send('finish');
  await phase('finished');
  for (const p of [first, second, h]) {
    assert.equal(p.score(first.id), 587);
    assert.equal(p.score(second.id), 61);
    assert.ok(p.game.final.a);
  }
  h.send('restart');
  await all(s => s.g === null && s.people.every(p => p.score === 0));
});

test('bluff: private simultaneous replies, anonymous voting, recovery and switching games', async t => {
  const {peer, all, restart} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Host', limit: 3, pin: '1234'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  const a = await peer();
  const b = await peer();
  a.send('join', {name: 'Guest A', code});
  b.send('join', {name: 'Guest B', code});
  await all(s => s.people.length === 3);
  const group = [h, a, b];
  const ids = group.map(p => p.id);
  await a.denied('mode', {mode: 'bluff'});
  h.send('mode', {mode: 'bluff'});
  await all(s => s.mode === 'bluff');
  await b.denied('rounds', {count: 5});
  const settingsStep = h.state.step;
  h.send('rounds', {count: 5});
  await all(s => s.step > settingsStep && s.count === 5);
  await a.denied('start');
  h.send('start');
  await phase('compose');
  assert.equal(h.game.count, 5);
  assert.ok(h.game.prompt);
  await b.denied('backLobby');
  await a.denied('ballot');
  await h.denied('ballot');
  await b.denied('line', {text: '  '});
  const composeStep = h.state.step;
  const lines = ['Synthetic true reply', 'Synthetic bluff A', 'Synthetic bluff B'];
  // All three requests originate in the same step, before any acknowledgement.
  group.forEach((p, i) => p.send('line', {text: lines[i]}));
  await all(s => s.g.written.length === 3);
  group.forEach((p, i) => {
    assert.equal(p.game.mine, lines[i]);
    assert.deepEqual(p.game.options, []);
    for (const other of lines.filter(line => line !== lines[i])) {
      assert.ok(!JSON.stringify(p.state).includes(other));
    }
  });
  await a.denied('line', {text: 'Second attempt'});
  h.send('ballot');
  await phase('vote');
  const keys = h.game.options.map(o => o.key);
  assert.equal(new Set(keys).size, 3);
  const [real, fakeA, fakeB] = lines.map(text => h.game.options.find(o => o.text === text).key);
  for (const p of group) {
    assert.deepEqual(p.game.options.map(o => o.key), keys);
    for (const o of p.game.options) {
      assert.equal(o.authors, null);
      assert.equal(o.voters, null);
      assert.equal(o.real, null);
      assert.equal(o.own, o.text === p.game.mine);
    }
  }
  await a.denied('guess', {key: fakeA});
  await b.denied('guess', {key: fakeB});
  await a.denied('guess', {key: real, step: composeStep});
  await h.denied('guess', {key: fakeA});
  await b.denied('show');
  a.send('guess', {key: real});
  b.send('guess', {key: fakeA});
  await all(s => s.g.voted.length === 2);
  await restart();
  await all(s => s.people.every(p => p.online));
  assert.equal(a.game.myVote, real);
  assert.equal(b.game.myVote, fakeA);
  assert.equal(h.game.myVote, null);
  for (const p of group) {
    assert.deepEqual(p.game.options.map(o => o.key), keys);
    assert.ok(p.game.options.every(o => o.voters === null && o.authors === null && o.real === null));
    assert.ok(p.state.people.every(player => player.score === 0));
  }
  await a.denied('guess', {key: fakeB});
  h.send('show');
  await phase('reveal');
  for (const p of group) {
    const correct = p.game.options.find(o => o.real);
    assert.equal(correct.key, real);
    assert.deepEqual(correct.voters, [a.id]);
    const bluff = p.game.options.find(o => o.key === fakeA);
    assert.deepEqual(bluff.authors, [a.id]);
    assert.deepEqual(bluff.voters, [b.id]);
    assert.equal(p.score(a.id), 3);
    assert.equal(p.score(b.id), 0);
  }
  await h.denied('show');
  await b.denied('endBluff');
  h.send('endBluff');
  await phase('finished');
  assert.equal(h.score(a.id), 3);
  h.send('restart');
  await all(s => s.g === null && s.people.every(p => p.score === 0));
  h.send('mode', {mode: 'quiz'});
  await all(s => s.mode === 'quiz');
  h.send('start', {id: b.id});
  await phase('board');
  b.send('pick', {row: 0, col: 0});
  await phase('read');
  await a.denied('backLobby');
  h.send('backLobby');
  await all(s => s.g === null);
  assert.deepEqual(group.map(p => p.id), ids);
  for (const p of group) {
    assert.equal(p.state.code, code);
    assert.equal(p.state.host, h.id);
    assert.equal(p.state.people.length, 3);
    for (const line of lines) assert.ok(!JSON.stringify(p.state).includes(line));
  }
});

test('who: private ballots, synchronized defense, verdict permissions, scores and recovery', async t => {
  const {peer, all, restart} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Host', limit: 2, pin: '1234'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  h.send('mode', {mode: 'who'});
  await all(s => s.mode === 'who');
  assert.equal(h.state.revealVotes, false);
  const a = await peer();
  a.send('join', {name: 'Guest A', code});
  await all(s => s.people.length === 2);
  await h.denied('start');
  const b = await peer();
  b.send('join', {name: 'Guest B', code});
  await all(s => s.people.length === 3);
  const group = [h, a, b];
  await a.denied('disclosure', {revealVotes: true});
  assert.ok(group.every(p=>p.state.spicy===true));
  await a.denied('spicy',{spicy:false});
  h.send('spicy',{spicy:false});
  await all(s=>s.spicy===false);
  h.send('start');
  await phase('nominate');
  assert.equal(h.game.count, 15);
  assert.ok(h.game.prompt);
  const firstStep = h.state.step;
  await h.denied('disclosure', {revealVotes: true});
  await h.denied('spicy',{spicy:true});
  await h.denied('nominate', {id: h.id});
  await a.denied('skipWho');
  a.send('nominate', {id: h.id});
  await all(s => s.g.voted.length === 1);
  await restart();
  await all(s => s.people.every(p => p.online));
  assert.equal(a.game.mine, h.id);
  assert.equal(h.game.mine, null);
  assert.equal(b.game.mine, null);
  await a.denied('nominate', {id: b.id});
  await b.denied('tally');
  for (const p of group) {
    assert.equal(p.game.phase, 'nominate');
    assert.deepEqual(p.game.results, []);
    assert.deepEqual(p.game.leaders, []);
    assert.deepEqual(p.game.awards, []);
    assert.ok(!('ballots' in p.game) && !('deck' in p.game));
    assert.ok(p.state.people.every(player => player.score === 0));
  }
  assert.ok(group.every(p => p.state.step === firstStep));
  h.send('nominate', {id: b.id});
  b.send('nominate', {id: h.id});
  await phase('defend');
  for (const p of group) {
    assert.ok(p.state.step > firstStep);
    assert.deepEqual(p.game.leaders, [h.id]);
    assert.equal(p.game.results.find(r => r.id === h.id).total, 2);
    assert.ok(p.game.results.every(r => r.voters === null));
    assert.ok(p.game.remainingMs > 0 && p.game.remainingMs <= 20000);
  }
  await a.denied('pauseClock');
  h.send('pauseClock');
  await all(s => s.g.paused);
  const frozen = h.game.remainingMs;
  await restart();
  await all(s => s.people.every(p => p.online));
  assert.ok(group.every(p => p.game.paused && p.game.remainingMs === frozen));
  await b.denied('resumeClock');
  h.send('resumeClock');
  await all(s => !s.g.paused);
  await a.denied('nextWho');
  await h.denied('endWho');
  await b.denied('judgeWho', {believe: true});
  h.send('nextWho');
  await phase('verdict');
  const judgmentStep = h.state.step;
  assert.deepEqual(new Set(h.game.eligible), new Set([a.id, b.id]));
  assert.ok(h.game.remainingMs > 0 && h.game.remainingMs <= 12000);
  await h.denied('judgeWho', {believe: true});
  await h.denied('endWho');
  await h.denied('score', {id: a.id, amount: 70});
  for (const believe of [null, 1, 'false', undefined]) await a.denied('judgeWho', {believe});
  a.send('judgeWho', {believe: true});
  await all(s => s.g.voted.includes(a.id));
  assert.equal(a.game.mine, 'yes');
  assert.equal(h.game.mine, null);
  assert.equal(b.game.mine, null);
  assert.ok(group.every(p => p.state.step === judgmentStep && p.game.verdict === null && p.score(h.id) === 0));
  await a.denied('judgeWho', {believe: false});
  b.send('judgeWho', {believe: true});
  await phase('outcome');
  for (const p of group) {
    assert.deepEqual(p.game.verdict, {yes: 2, no: 0, delta: 2});
    assert.equal(p.score(h.id), 2);
    assert.equal(p.score(a.id), 0);
    assert.equal(p.score(b.id), 0);
    assert.ok(p.game.remainingMs > 0 && p.game.remainingMs <= 6000);
  }
  await b.denied('judgeWho', {believe: true, step: judgmentStep});
  await h.denied('tally');
  h.send('pauseClock');
  await all(s => s.g.paused);
  await restart();
  await all(s => s.people.every(p => p.online));
  assert.ok(group.every(p => p.game.phase === 'outcome' && p.game.paused && p.score(h.id) === 2));
  h.send('resumeClock');
  await all(s => !s.g.paused);
  h.send('nextWho');
  await phase('nominate');
  await a.denied('nominate', {id: b.id, step: firstStep});
  h.send('skipWho');
  await all(s => s.g.number === 3);
  assert.ok(group.every(p => p.game.voted.length === 0 && p.game.mine === null));
  h.send('nominate', {id: a.id});
  await all(s => s.g.voted.length === 1);
  h.send('tally');
  await phase('defend');
  assert.deepEqual(a.game.leaders, [a.id]);
  h.send('nextWho');
  await phase('verdict');
  await b.denied('judgeWho', {believe: true, step: judgmentStep});
  h.send('judgeWho', {believe: false});
  b.send('judgeWho', {believe: false});
  await phase('outcome');
  assert.deepEqual(a.game.verdict, {yes: 0, no: 2, delta: -1});
  assert.ok(group.every(p => p.score(h.id) === 2 && p.score(a.id) === -1));
  await b.denied('endWho');
  h.send('endWho');
  await phase('finished');
  assert.ok(h.game.awards.some(award => award.leaders.includes(h.id) && award.total === 2));
  assert.ok(group.every(p => p.score(h.id) === 2 && p.score(a.id) === -1));
  h.send('restart');
  await all(s => s.g === null && s.people.every(p => p.score === 0));
});

test('who: opt-in disclosure waits for each ballot, repeat tie draws lots, judgments stay private', async t => {
  const {peer, all} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Host', mode: 'who', pin: '1234'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  const a = await peer(), b = await peer();
  a.send('join', {name: 'A', code});
  b.send('join', {name: 'B', code});
  await all(s => s.people.length === 3);
  const group = [h, a, b];
  const ids = group.map(p => p.id);

  // Even with disclosure enabled, the server must wait until voting closes.
  h.send('disclosure', {revealVotes: true});
  await all(s => s.revealVotes === true);
  h.send('start');
  await phase('nominate');
  const originalStep = h.state.step;
  h.send('nominate', {id: a.id});
  a.send('nominate', {id: b.id});
  await all(s => s.g.voted.length === 2);
  assert.equal(b.game.mine, null);
  assert.ok(group.every(p => p.game.results.length === 0));
  b.send('nominate', {id: h.id});
  await phase('runoff');
  for (const p of group) {
    assert.deepEqual(new Set(p.game.candidates), new Set(ids));
    assert.deepEqual(new Set(p.game.eligible), new Set(ids));
    assert.equal(p.game.mine, null);
    for (const [voter, target] of [[h, a], [a, b], [b, h]]) {
      assert.deepEqual(p.game.results.find(r => r.id === target.id).voters, [voter.id]);
    }
  }
  const initial = h.game.results;
  await h.denied('nominate', {id: b.id, step: originalStep});
  await b.denied('nominate', {id: b.id});
  h.send('nominate', {id: b.id});
  b.send('nominate', {id: a.id});
  await all(s => s.g.voted.length === 2);
  assert.equal(a.game.mine, null);
  for (const p of group) assert.deepEqual(p.game.results, initial);
  a.send('nominate', {id: h.id});
  await phase('defend');
  const [defender] = h.game.leaders;
  assert.ok(ids.includes(defender));
  for (const p of group) {
    assert.equal(p.game.byLot, true);
    assert.deepEqual(p.game.leaders, [defender]);
    for (const [voter, target] of [[h, b], [b, a], [a, h]]) {
      assert.deepEqual(p.game.results.find(r => r.id === target.id).voters, [voter.id]);
    }
  }
  h.send('nextWho');
  await phase('verdict');
  const [x, y] = group.filter(p => p.id !== defender);
  x.send('judgeWho', {believe: false});
  await all(s => s.g.voted.length === 1);
  assert.equal(x.game.mine, 'no');
  for (const p of group) {
    assert.equal(p.game.verdict, null);
    assert.ok(!('judgments' in p.game) && !('ballots' in p.game));
    if (p !== x) assert.equal(p.game.mine, null);
  }
  y.send('judgeWho', {believe: true});
  await phase('outcome');
  for (const p of group) {
    assert.deepEqual(p.game.verdict, {yes: 1, no: 1, delta: 0});
    assert.ok(p.state.people.every(player => player.score === 0));
  }
  h.send('backLobby');
  await all(s => s.g === null);
  h.send('mode', {mode: 'quiz'});
  await all(s => s.mode === 'quiz');
  assert.deepEqual(group.map(p => p.id), ids);
  assert.ok(group.every(p => p.state.code === code && p.state.host === h.id));
});

test('who: only outsiders break a partial tie, runoff votes do not count for awards', async t => {
  const {peer, all} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Host', mode: 'who', pin: '1234'});
  await h.wait(s => !!s.code);
  const [a, b, c] = await Promise.all([peer(), peer(), peer()]);
  [a, b, c].forEach((p, i) => p.send('join', {name: 'Guest ' + i, code: h.state.code}));
  await all(s => s.people.length === 4);
  h.send('start');
  await phase('nominate');
  const category = h.game.cat;
  for (const [voter, target] of [[h, a], [a, h], [b, a], [c, h]]) {
    voter.send('nominate', {id: target.id});
  }
  await phase('runoff');
  const group = [h, a, b, c];
  for (const p of group) {
    assert.deepEqual(new Set(p.game.candidates), new Set([a.id, h.id]));
    assert.deepEqual(new Set(p.game.eligible), new Set([b.id, c.id]));
    assert.ok(p.game.results.every(row => row.voters === null));
  }
  await h.denied('nominate', {id: a.id});
  await a.denied('nominate', {id: h.id});
  await b.denied('nominate', {id: c.id});
  b.send('nominate', {id: a.id});
  await all(s => s.g.voted.length === 1);
  await b.denied('nominate', {id: h.id});
  await c.denied('tally');
  h.send('tally');
  await phase('defend');
  for (const p of group) {
    assert.deepEqual(p.game.leaders, [a.id]);
    assert.ok(!p.game.byLot);
    assert.equal(p.game.results.find(row => row.id === a.id).total, 1);
    assert.ok(p.game.results.every(row => row.voters === null));
  }
  h.send('nextWho');
  await phase('verdict');
  h.send('judgeWho', {believe: true});
  b.send('judgeWho', {believe: true});
  c.send('judgeWho', {believe: false});
  await phase('outcome');
  assert.deepEqual(a.game.verdict, {yes: 2, no: 1, delta: 2});
  h.send('endWho');
  await phase('finished');
  for (const p of group) {
    const award = p.game.awards.find(row => row.cat === category);
    assert.equal(award.total, 2);
    assert.deepEqual(new Set(award.leaders), new Set([a.id, h.id]));
    assert.equal(p.score(a.id), 2);
    assert.equal(p.score(h.id), 0);
  }
});

// The three-second countdown itself lasts as long as the default event timeout.
async function waitForSpeech(p, all) {
  const signal = AbortSignal.timeout(6000);
  while (p.game.phase === 'countdown') await once(p.socket, 'update', {signal});
  await all(s => s.g.phase === 'speaking');
}

test('dare: simultaneous bids, live counting, persisted review, score correction and room reuse', async t => {
  const {peer, all, restart} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Host', limit: 2, pin: '1234'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  h.send('mode', {mode: 'dare'});
  await all(s => s.mode === 'dare');
  assert.equal(h.state.dareRounds, 10);
  assert.equal(h.state.dareSpicy, true);
  const a = await peer();
  a.send('join', {name: 'Guest A', code});
  await all(s => s.people.length === 2);
  await h.denied('start');
  const b = await peer();
  b.send('join', {name: 'Guest B', code});
  await all(s => s.people.length === 3);
  const group = [h, a, b];
  const ids = group.map(p => p.id);
  const settings = {rounds: 5, spicy: false};
  await a.denied('dareSettings', settings);
  await h.denied('dareSettings', {...settings, rounds: 7});
  h.send('dareSettings', settings);
  await all(s => s.dareRounds === 5 && s.dareSpicy === false);
  h.send('start');
  await phase('bidding');
  const firstStep = h.state.step;
  assert.equal(h.game.count, 5);
  assert.ok(h.game.prompt);
  assert.deepEqual(new Set(h.game.participants), new Set(ids));
  assert.equal(h.game.clockMs, 20000);
  await h.denied('dareSettings', {rounds: 10, spicy: true});
  await a.denied('skipDare');
  for (const amount of [1, 21, 2.5, '3']) await h.denied('raiseDare', {amount});
  h.send('raiseDare', {amount: 2});
  await all(s => s.g.bid === 2);
  await h.denied('raiseDare', {amount: 3});
  await h.denied('passDare');
  await b.denied('raiseDare', {amount: 2});
  // Arrival order must not let the smaller bid overwrite the larger one.
  b.send('raiseDare', {amount: 3, step: firstStep});
  a.send('raiseDare', {amount: 4, step: firstStep});
  await all(s => s.g.bid === 4);
  assert.ok(group.every(p => p.state.step === firstStep && p.game.leader === a.id));
  assert.deepEqual(a.game.bids.at(-1), {id: a.id, amount: 4});
  assert.equal(h.game.clockMs, 8000);
  await a.denied('closeDare');
  b.send('passDare');
  await all(s => s.g.passed.includes(b.id));
  await b.denied('raiseDare', {amount: 5});
  h.send('passDare');
  await phase('ready');
  assert.equal(a.game.judge, h.id);
  await h.denied('raiseDare', {amount: 5, step: firstStep});
  await b.denied('startDareClock');
  await h.denied('countDare', {delta: 1});
  a.send('startDareClock');
  await phase('countdown');
  assert.equal(h.game.clockMs, 3000);
  await h.denied('startDareClock');
  await waitForSpeech(h, all);
  assert.equal(h.game.clockMs, 20000);
  const liveStep = h.state.step;
  await a.denied('countDare', {delta: 1});
  await b.denied('stopDare');
  await h.denied('settleDare');
  await h.denied('countDare', {delta: 3});
  await h.denied('countDare', {delta: -1});
  for (const delta of [1, 1, 1, 1, 1, -1]) h.send('countDare', {delta});
  // Acknowledge the entire burst on the same connection before checking totals.
  h.send('stopDare');
  await phase('review');
  assert.ok(group.every(p => p.game.answers === 4));
  await h.denied('countDare', {delta: 1, step: liveStep});
  await restart();
  await all(s => s.people.every(p => p.online));
  assert.ok(group.every(p => p.game.phase === 'review' && p.game.answers === 4 && p.game.bid === 4));
  await a.denied('settleDare');
  h.send('settleDare');
  await phase('result');
  assert.ok(group.every(p => p.score(a.id) === 4 && p.game.result.delta === 4));
  await h.denied('settleDare');
  await h.denied('skipDare');
  await b.denied('undoDare');
  h.send('undoDare');
  await phase('review');
  assert.ok(group.every(p => p.score(a.id) === 0 && p.game.answers === 4));
  await h.denied('undoDare');
  h.send('countDare', {delta: -1});
  await all(s => s.g.answers === 3);
  h.send('settleDare');
  await phase('result');
  assert.ok(group.every(p => p.score(a.id) === -4 && p.game.result.delta === -4));
  await a.denied('nextDare');
  h.send('nextDare');
  await phase('bidding');
  assert.ok(group.every(p => p.game.number === 2 && !p.game.bids.length && !p.game.passed.length));
  await b.denied('raiseDare', {amount: 7, step: firstStep});
  a.send('raiseDare', {amount: 6});
  await all(s => s.g.bid === 6);
  await h.denied('closeDare', {amount: 5});
  h.send('closeDare', {amount: 6});
  await phase('ready');
  h.send('skipDare');
  await phase('result');
  assert.ok(group.every(p => p.game.result.reason === 'skipped' && p.score(a.id) === -4));
  await h.denied('undoDare');
  await a.denied('endDare');
  h.send('endDare');
  await phase('finished');
  assert.ok(group.every(p => p.score(a.id) === -4));
  h.send('restart');
  await all(s => !s.g && s.people.every(p => p.score === 0));
  h.send('start');
  await phase('bidding');
  assert.equal(h.game.number, 1);
  h.send('backLobby');
  await all(s => !s.g);
  h.send('mode', {mode: 'quiz'});
  await all(s => s.mode === 'quiz');
  assert.deepEqual(group.map(p => p.id), ids);
  assert.ok(group.every(p => p.state.code === code && p.state.host === h.id));
});

test('dare: all-pass round scores nothing, host competes under an independent referee', async t => {
  const {peer, all} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Host', mode: 'dare', pin: '1234'});
  await h.wait(s => !!s.code);
  const a = await peer(), b = await peer();
  const group = [h, a, b];
  a.send('join', {name: 'A', code: h.state.code});
  b.send('join', {name: 'B', code: h.state.code});
  await all(s => s.people.length === 3);
  h.send('start');
  await phase('bidding');
  for (const p of group) p.send('passDare');
  await phase('result');
  assert.equal(h.game.result.reason, 'empty');
  assert.ok(group.every(p => p.state.people.every(player => player.score === 0)));
  await h.denied('undoDare');
  h.send('nextDare');
  await phase('bidding');
  h.send('raiseDare', {amount: 20});
  await phase('ready');
  const first = [a, b].find(p => p.id === h.game.judge);
  assert.ok(first);
  assert.ok(group.every(p => p.game.leader === h.id && p.game.judge === first.id));
  first.send('startDareClock');
  await phase('countdown');
  await waitForSpeech(h, all);
  await h.denied('countDare', {delta: 1});
  await h.denied('stopDare');
  first.send('countDare', {delta: 1});
  await all(s => s.g.answers === 1);
  // Losing the referee freezes the timer. Reconnecting must not grant two counters.
  const judge = first === a ? b : a;
  const {code, token} = first.state;
  first.socket.terminate();
  await h.wait(s => s.g.paused && s.g.judge === judge.id);
  await first.connect();
  first.send('resume', {code, token});
  await all(s => s.g.paused && s.g.judge === judge.id && s.people.every(p => p.online));
  assert.ok(group.every(p => p.game.answers === 1));
  await judge.denied('countDare', {delta: 1});
  judge.send('resumeDare');
  await all(s => !s.g.paused);
  await first.denied('countDare', {delta: 1});
  const step = judge.state.step;
  for (let i = 1; i < 20; i++) judge.send('countDare', {delta: 1, step});
  await all(s => s.g.answers === 20);
  await judge.denied('countDare', {delta: 1});
  judge.send('stopDare');
  await phase('review');
  await h.denied('settleDare');
  judge.send('settleDare');
  await phase('result');
  assert.ok(group.every(p => p.game.result.reason === 'scored' && p.score(h.id) === 20 && p.score(judge.id) === 0));
  await judge.denied('undoDare');
  h.send('undoDare');
  await phase('review');
  assert.ok(group.every(p => p.score(h.id) === 0 && p.game.answers === 20));
});

test('bongo: discovery, seats, spectator rotation and switching games in the same room', async t => {
  const {url, peer, all} = await fixture(t);
  const config = await (await fetch(url + '/config')).json();
  assert.ok(config.games.includes('bongo'));
  assert.equal((await fetch(url + '/bongo.json')).status, 404);
  const h = await peer();
  h.send('create', {name: 'Ведущий', pin: '1234', mode: 'bongo', limit: 12});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  assert.equal(h.state.mode, 'bongo');
  assert.equal(h.state.limit, 7);
  assert.ok(!('bongoPack' in h.state) && !('quizPack' in h.state));
  await h.denied('quizPack', {pack:'classic'});
  assert.match(await (await fetch(url + '/qr/' + code + '?game=bongo')).text(), /<svg/);
  h.send('limit', {limit: 2});
  await all(s => s.limit === 2);
  const a = await peer(), b = await peer();
  a.send('join', {name: 'А', code});
  b.send('join', {name: 'Б', code, spectator: true});
  await all(s => s.people.length === 3);
  await h.denied('start');
  await h.denied('transfer', {id: b.id});
  b.send('bongoRole', {id: b.id, spectator: false});
  await all(s => s.people.every(p => !p.spectator));
  const c = await peer();
  await c.denied('join', {name: 'В', code});
  c.send('join', {name: 'В', code, spectator: true});
  const watching = id => all(s => s.people.length === 4 &&
    s.people.filter(p => p.spectator).length === 1 && s.people.some(p => p.spectator && p.id === id));
  await c.wait(s => !!s.me);
  await watching(c.id);
  await c.denied('bongoRole', {id: c.id, spectator: false});
  await c.denied('bongoRole', {id: b.id, spectator: true});
  h.send('bongoRole', {id: b.id, spectator: true});
  await all(s => s.people.filter(p => p.spectator).length === 2);
  c.send('bongoRole', {id: c.id, spectator: false});
  await watching(b.id);
  await a.denied('bongoSettings', {long: true});
  await h.denied('bongoSettings', {pack: 'unknown', long: true});
  h.send('bongoSettings', {long: true});
  await all(s => s.bongoLong && !('bongoPack' in s));
  h.send('start');
  await all(s => s.g?.phase === 'writeBongo');
  assert.equal(h.game.clockMs, 180000);
  assert.deepEqual(b.game.tasks, []);
  assert.deepEqual(new Set(h.game.players), new Set([h.id, a.id, c.id]));
  await b.denied('answerBongo', {id: h.game.tasks[0].id, backup: true});
  await b.denied('bongoRole', {id: b.id, spectator: false});
  await c.denied('nextBongo');
  h.send('nextBongo');
  await all(s => s.g.phase === 'promptBongo' && !('options' in s.g));
  h.send('nextBongo');
  await all(s => s.g.phase === 'revealBongo' && s.g.reason === 'empty');
  h.send('backLobby');
  await all(s => !s.g);
  h.send('mode', {mode: 'bluff'});
  await all(s => s.mode === 'bluff' && s.limit >= 3 && s.people.every(p => !p.spectator));
  h.send('start');
  await all(s => s.g?.phase === 'compose');
  h.send('backLobby');
  await all(s => !s.g);
  h.send('mode', {mode: 'bongo'});
  await all(s => s.mode === 'bongo');
  for (const p of [h, a, b, c]) {
    assert.equal(p.state.code, code);
    assert.deepEqual(new Set(p.state.people.map(x => x.id)), new Set([h.id, a.id, b.id, c.id]));
    assert.equal(p.state.bongoLong, true);
    assert.ok(!('bongoPack' in p.state) && !('quizPack' in p.state));
  }
});

test('bongo: staged answers, late viewer, paused ballot recovery, private standings and replay', async t => {
  const {peer, all, restart} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Ведущий', pin: '1234', mode: 'bongo'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  const a = await peer(), b = await peer();
  a.send('join', {name: 'А', code});
  b.send('join', {name: 'Б', code});
  await all(s => s.people.length === 3);
  const players = [h, a, b];
  const scores = new Map(players.map(p => [p.id, 0]));
  const hidden = p => assert.ok(p.state.people.every(x => !('score' in x)));
  const prompts = new Set();
  let viewer, botAppearances = 0;
  h.send('start');
  for (let round = 1; round <= 3; round++) {
    await phase('writeBongo');
    const final = round === 3;
    const count = final ? 2 : 3;
    assert.equal(h.game.count, count);
    assert.equal(h.game.round, round);
    if (viewer) assert.deepEqual(viewer.game.tasks, []);
    const writeStep = h.state.step;
    const submissions = players.flatMap((p, i) => {
      hidden(p);
      assert.equal(p.game.tasks.length, final ? 1 : 2);
      return p.game.tasks.map(({id, prompt, cues}, j) => {
        if (final) assert.equal(cues.length, 3);
        else assert.equal(cues, undefined);
        const lines = ['Реплика ' + [round, i, j].join('-')];
        if (final) lines.push('Продолжение ' + i, 'Финал ' + i);
        return {p, id, prompt, lines, cues};
      });
    });
    const first = submissions[0];
    await a.denied('answerBongo', {id: first.id, backup: true});
    // Both tasks from one player share the same step. Once everyone sees the
    // ready marker, the text and task IDs must still be private.
    for (const {p, id, lines} of submissions) if (p === h) p.send('answerBongo', {id, lines, step: writeStep});
    await all(s => s.g.ready.includes(h.id));
    assert.deepEqual(h.game.tasks[0].lines, first.lines);
    for (const p of viewer ? [a, b, viewer] : [a, b]) {
      const payload = JSON.stringify(p.state);
      assert.ok(!payload.includes(first.lines[0]) && !payload.includes(first.id));
      assert.ok(!payload.includes(h.state.token));
    }
    for (const {p, id, lines} of submissions) if (p !== h) p.send('answerBongo', {id, lines, step: writeStep});
    for (let n = 1; n <= count; n++) {
      await phase('promptBongo');
      assert.equal(h.game.number, n);
      const {prompt, cues} = h.game;
      assert.ok(!prompts.has(prompt));
      prompts.add(prompt);
      assert.deepEqual(cues, submissions.find(s => s.prompt === prompt).cues);
      const audience = viewer ? [...players, viewer] : players;
      const firstVote = prompts.size === 1;
      const previewStep = h.state.step;
      let shown = [];
      for (const [i, stage] of ['promptBongo', 'previewBongo', 'secondBongo'].entries()) {
        await phase(stage);
        if (firstVote) await a.denied('pickBongo', {index: 0, bis: true});
        for (const p of audience) {
          hidden(p);
          assert.equal(p.game.prompt, prompt);
          assert.deepEqual(p.game.cues, cues);
          assert.ok(!('tasks' in p.game || 'canVote' in p.game || 'votes' in p.game || 'duels' in p.game));
          if (i === 0) assert.ok(!('options' in p.game));
          else {
            assert.equal(p.game.clockMs, final ? 3500 : 1800);
            assert.equal(p.game.options.length, i);
            assert.deepEqual(p.game.options.slice(0, i - 1), shown);
            assert.ok(p.game.options.every(o => Object.keys(o).join() === 'lines'));
          }
          const payload = JSON.stringify(p.state);
          for (const s of submissions) {
            assert.ok(!payload.includes(s.id));
            const visible = p.game.options?.some(o => o.lines[0] === s.lines[0]);
            assert.equal(payload.includes(s.lines[0]), !!visible);
          }
        }
        shown = h.game.options || [];
        // Let one real preview expire for all four independent clients.
        // Speed up the other transitions with the host's stage control.
        if (!(round === 2 && n === 1 && stage === 'previewBongo')) h.send('nextBongo');
      }
      await phase('voteBongo');
      const { options } = h.game;
      assert.deepEqual(options, shown);
      assert.equal(h.game.clockMs, 20_000);
      if (!viewer) {
        assert.equal(h.game.total, 1);
        viewer = await peer();
        await viewer.denied('join', {name: 'Зритель', code});
        viewer.send('join', {name: 'Зритель', code, spectator: true});
        await all(s => s.people.length === 4 && s.g?.total === 2);
      }
      const group = [...players, viewer];
      const voters = group.filter(p => p.game.canVote);
      assert.ok(voters.includes(viewer));
      assert.equal(h.game.total, final ? null : voters.length);
      const authors = submissions.filter(s => s.prompt === prompt).map(s => s.p);
      for (const p of group) {
        hidden(p);
        assert.equal(p.game.canVote, !authors.includes(p));
        assert.deepEqual(p.game.options, options);
        assert.equal(p.game.mine, null);
        assert.ok(!('duels' in p.game || 'tasks' in p.game || 'votes' in p.game));
        for (const o of p.game.options) {
          assert.deepEqual(Object.keys(o), ['lines']);
          assert.equal(o.lines.length, final ? 3 : 1);
        }
        const payload = JSON.stringify(p.state);
        for (const s of submissions) {
          assert.ok(!payload.includes(s.id));
          assert.equal(payload.includes(s.lines[0]), s.prompt === prompt);
        }
      }
      if (firstVote) {
        await authors[0].denied('pickBongo', {index: 0});
        await viewer.denied('pickBongo', {index: 0, step: writeStep});
        await viewer.denied('pickBongo', {index: 0, step: previewStep});
        viewer.send('pickBongo', {index: 0, bis: true});
        await all(s => s.g.voted === 1);
        await a.denied('pauseBongo');
        h.send('pauseBongo');
        await all(s => s.g.paused);
        const frozen = h.game.remainingMs;
        await restart();
        await all(s => s.people.every(p => p.online));
        for (const p of group) {
          assert.ok(p.game.paused && p.game.remainingMs === frozen);
          assert.equal(p.game.mine, p === viewer ? 0 : null);
          assert.equal(p.game.bisAvailable, p !== viewer);
          assert.deepEqual(p.game.options, options);
          hidden(p);
        }
        await h.denied('nextBongo');
        h.send('pauseBongo');
        await all(s => !s.g.paused);
        await viewer.denied('pickBongo', {index: 1});
      }
      for (const p of voters) if (p.game.canVote) p.send('pickBongo', {index: 0});
      await phase('revealBongo');
      const [winner, loser] = h.game.options;
      assert.equal(h.game.reason, 'sweep');
      assert.equal(winner.points, 1200 * round + (firstVote ? 150 : 0));
      assert.equal(loser.points, 0);
      assert.deepEqual(new Set(winner.voters), new Set(voters.map(p => p.id)));
      assert.deepEqual(winner.bis, firstVote ? [viewer.id] : []);
      for (const option of h.game.options) {
        if (option.author === 'bot') {
          assert.equal(round, 3);
          assert.equal(n, 1);
          botAppearances++;
        } else {
          const s = submissions.find(x => x.p.id === option.author && x.prompt === prompt);
          assert.deepEqual(option.lines, s.lines);
          scores.set(option.author, scores.get(option.author) + option.points);
        }
      }
      for (const p of group) {
        assert.deepEqual(p.game.options, h.game.options);
        hidden(p);
      }
      h.send('nextBongo');
    }
    if (!final) {
      await phase('boardBongo');
      assert.equal(h.game.clockMs, 4500);
      for (const p of [...players, viewer]) hidden(p);
      h.send('nextBongo');
    }
  }
  await phase('finished');
  assert.equal(prompts.size, 8);
  assert.equal(botAppearances, 1);
  for (const p of [...players, viewer]) {
    assert.equal(p.score(viewer.id), 0);
    for (const [id, score] of scores) assert.equal(p.score(id), score);
  }
  await viewer.denied('restart');
  h.send('restart');
  await all(s => !s.g && s.people.every(p => p.score === 0));
  h.send('start');
  await phase('writeBongo');
  assert.deepEqual(viewer.game.tasks, []);
  assert.ok(viewer.game.bisAvailable);
  for (const p of players) {
    assert.equal(p.state.code, code);
    assert.ok(p.game.tasks.every(task => !task.lines && !prompts.has(task.prompt)));
  }
});

test('quiz: categories belong only to the quiz, persist after reconnect and stay private on the board', async t => {
  const {peer, all, url, restart} = await fixture(t);
  const h = await peer();
  h.send('create', {name:'Ведущий', pin:'1234', mode:'quiz'});
  await h.wait(s=>!!s.code);
  const a = await peer();
  a.send('join', {name:'Игрок', code:h.state.code});
  await all(s=>s.people.length===2);
  assert.equal((await fetch(url+'/quiz-packs.json')).status,404);
  assert.equal(a.state.quizPack,'personal');
  await a.denied('quizPack',{pack:'newyear'});
  for(const pack of ['constructor','mix','chat','unknown',null])await h.denied('quizPack',{pack});
  for(const pack of ['newyear','classic','cinema','science','personal']){
    h.send('quizPack',{pack});
    await all(s=>s.quizPack===pack);
    if(pack==='newyear'){
      await restart();
      await all(s=>s.quizPack===pack && s.people.every(p=>p.online));
    }
    h.send('start',{id:a.id});
    await all(s=>s.g?.phase==='board');
    await h.denied('quizPack',{pack:'classic'});
    assert.equal(h.state.quizPack,pack);
    assert.equal(a.game.board.length,4);
    if(pack==='newyear')assert.equal(a.game.board[0].title,'У ёлки');
    if(pack==='personal')assert.equal(a.game.board[0].title,'Тема 1');
    assert.equal(a.game.current,null);
    a.send('pick',{row:0,col:0});
    await all(s=>s.g?.phase==='read');
    assert.ok(h.game.current.a);
    assert.equal(a.game.current.a,null);
    assert.equal(h.game.current.q,a.game.current.q);
    if(pack==='newyear'){
      await restart();
      await all(s=>s.g?.phase==='read' && s.people.every(p=>p.online));
      assert.equal(a.game.current.a,null);
      assert.equal(a.state.quizPack,pack);
    }
    h.send('backLobby');
    await all(s=>!s.g);
  }
  h.send('quizPack',{pack:'science'});
  await all(s=>s.quizPack==='science');
  h.send('mode',{mode:'bongo'});
  await all(s=>s.mode==='bongo');
  assert.equal(h.state.quizPack,undefined);
  await h.denied('quizPack',{pack:'newyear'});
  h.send('mode',{mode:'quiz'});
  await all(s=>s.mode==='quiz' && s.quizPack==='science');
});

test('radio: six seats, no spectators and no silent removals when switching games', async t => {
  const {peer, all, url} = await fixture(t);
  assert.ok((await (await fetch(url + '/config')).json()).games.includes('radio'));
  const h = await peer();
  h.send('create', {name: 'Host', mode: 'quiz', limit: 6, pin: '1234'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  const guests = await Promise.all(Array.from({length: 6}, () => peer()));
  guests.forEach((p, i) => p.send('join', {name: 'Guest ' + i, code}));
  await all(s => s.people.length === 7);
  await h.denied('mode', {mode: 'radio'});
  assert.equal(h.state.mode, 'quiz');
  assert.equal(h.state.people.length, 7);
  guests.pop().send('leave');
  const group = [h, ...guests];
  const everyone = predicate => Promise.all(group.map(p => p.wait(predicate)));
  await everyone(s => s.people.length === 6);
  h.send('mode', {mode: 'radio'});
  await everyone(s => s.mode === 'radio' && s.limit === 5);
  await h.denied('limit', {limit: 6});
  const extra = await peer();
  await extra.denied('join', {name: 'Extra', code});
  h.send('start');
  await everyone(s => s.g?.phase === 'signalRadio');
  const ids = new Set(group.map(p => p.id));
  for (const p of group) assert.deepEqual(new Set(p.game.players), ids);
  await guests[0].denied('backLobby');
  h.send('backLobby');
  await everyone(s => !s.g);
  h.send('mode', {mode: 'quiz'});
  await everyone(s => s.mode === 'quiz');
  h.send('start', {id: guests[1].id});
  await everyone(s => s.g?.phase === 'board');
  for (const p of group) {
    assert.equal(p.state.code, code);
    assert.deepEqual(new Set(p.state.people.map(x => x.id)), ids);
    assert.ok(!('hand' in p.game || 'signals' in p.game));
  }
});

test('radio: private cards and signals survive restart, swaps invalidate confirmations', async t => {
  const {peer, all, restart} = await fixture(t);
  const phase = name => all(s => s.g?.phase === name);
  const h = await peer();
  h.send('create', {name: 'Host', mode: 'radio', limit: 2, pin: '1234'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  await h.denied('start');
  const a = await peer(), b = await peer();
  await a.denied('join', {name: 'A', code, spectator: true});
  a.send('join', {name: 'A', code});
  b.send('join', {name: 'B', code});
  await all(s => s.people.length === 3);
  const group = [h, a, b];
  const ids = group.map(p => p.id);
  await a.denied('start');
  const {token} = b.state;
  b.socket.terminate();
  await h.wait(s => s.people.some(p => p.id === b.id && !p.online));
  await h.denied('start');
  b.state = null;
  await b.connect();
  b.send('resume', {code, token});
  await all(s => s.people.every(p => p.online));
  assert.equal(b.id, ids[2]);
  h.send('start');
  await phase('signalRadio');
  const hands = Object.fromEntries(group.map(p => [p.id, p.game.hand]));
  const flop = h.game.community;
  const checkPrivate = size => {
    const community = h.game.community;
    assert.equal(community.length, size);
    assert.deepEqual(community.slice(0, 3), flop);
    assert.equal(new Set([...community, ...Object.values(hands).flat()]).size, size + 6);
    for (const p of group) {
      assert.deepEqual(p.game.community, community);
      assert.deepEqual(p.game.hand, hands[p.id]);
      assert.equal(p.game.hand.length, 2);
      assert.ok(p.game.label);
      assert.equal(new Set(p.game.best).size, 5);
      assert.equal(p.game.result, null);
      // Scan the entire wire message, including the host's, for hidden cards.
      const payload = JSON.stringify(p.state);
      const cards = [...payload.matchAll(/"([2-9TJQKA][cdhs])"/g)].map(m => m[1]);
      assert.deepEqual(new Set(cards), new Set([...community, ...p.game.hand]));
      assert.ok(!('deck' in p.game || 'hands' in p.game || 'upcoming' in p.game));
    }
  };
  checkPrivate(3);
  const signalStep = h.state.step;
  await a.denied('shiftRadio', {value: 1});
  await h.denied('nextRadio');
  await b.denied('signalRadio', {value: 3});
  h.send('signalRadio', {value: 0});
  a.send('signalRadio', {value: 2});
  await all(s => s.g.ready.length === 2);
  for (const p of group) {
    assert.equal(p.state.step, signalStep);
    assert.deepEqual(p.game.signals, p === b ? {} : {[p.id]: p === h ? 0 : 2});
  }
  b.send('signalRadio', {value: 1});
  await phase('shiftRadio');
  const shiftStep = h.state.step;
  assert.ok(shiftStep > signalStep);
  const signals = {[h.id]: 0, [a.id]: 2, [b.id]: 1};
  await b.denied('shiftRadio', {value: 1, step: signalStep});
  await h.denied('shiftRadio', {value: 2});
  b.send('shiftRadio', {value: -1});
  await all(s => s.g.ready.includes(b.id));
  const turn = h.game.community;
  await restart();
  await all(s => s.people.every(p => p.online));
  checkPrivate(4);
  for (const p of group) {
    assert.equal(p.state.step, shiftStep);
    assert.deepEqual(p.game.community, turn);
    assert.deepEqual(p.game.signals, signals);
    assert.deepEqual(p.game.shifts, p === b ? {[b.id]: -1} : {});
    assert.deepEqual(p.game.ready, [b.id]);
  }
  h.send('shiftRadio', {value: 0});
  a.send('shiftRadio', {value: 1});
  await phase('tuneRadio');
  checkPrivate(5);
  const tuneStep = h.state.step;
  const order = h.game.order;
  assert.deepEqual(new Set(order), new Set(ids));
  for (const p of group) {
    assert.deepEqual(p.game.shifts, {[h.id]: 0, [a.id]: 1, [b.id]: -1});
    assert.deepEqual(p.game.order, order);
  }
  await b.denied('swapRadio', {id: b.id});
  await a.denied('readyRadio', {ready: 'true'});
  a.send('readyRadio', {ready: true});
  h.send('readyRadio', {ready: true});
  await all(s => s.g.ready.length === 2);
  assert.ok(group.every(p => p.state.step === tuneStep));
  h.send('readyRadio', {ready: false});
  await all(s => s.g.ready.length === 1 && s.g.ready[0] === a.id);
  b.send('swapRadio', {id: h.id});
  await all(s => s.step > tuneStep && !s.g.ready.length);
  const swapped = order.map(id => id === b.id ? h.id : id === h.id ? b.id : id);
  for (const p of group) assert.deepEqual(p.game.order, swapped);
  await a.denied('readyRadio', {ready: true, step: tuneStep});
  await h.denied('swapRadio', {id: a.id, step: tuneStep});
  checkPrivate(5);
  for (const p of group) p.send('readyRadio', {ready: true});
  await phase('resultRadio');
  const {result} = h.game;
  assert.equal(typeof result.success, 'boolean');
  assert.equal(typeof result.saved, 'boolean');
  assert.deepEqual(new Set(result.correct), new Set(ids));
  for (const p of group) {
    assert.deepEqual(p.game.result, result);
    assert.deepEqual(result.hands[p.id].hand, hands[p.id]);
    assert.ok(result.hands[p.id].label);
    assert.equal(result.hands[p.id].best.length, 5);
  }
  await b.denied('nextRadio');
  h.send('nextRadio');
  await phase('signalRadio');
  assert.ok(group.every(p => p.game.number === 2 && !p.game.result && !p.game.ready.length));
});

test('radio: a two-person team plays to three wins or losses and reuses the room', async t => {
  const {peer, all} = await fixture(t);
  const h = await peer();
  h.send('create', {name: 'Host', mode: 'radio', limit: 1, pin: '1234'});
  await h.wait(s => !!s.code);
  const {code} = h.state;
  const a = await peer();
  a.send('join', {name: 'A', code});
  await all(s => s.people.length === 2);
  h.send('start');
  await all(s => s.g?.phase === 'signalRadio');
  for (let n = 1; n <= 5 && h.game.phase !== 'finished'; n++) {
    assert.equal(h.game.number, n);
    const {wins, losses, shield} = h.game;
    for (const [type, fields, phase] of [
      ['signalRadio', {value: 1}, 'shiftRadio'],
      ['shiftRadio', {value: 0}, 'tuneRadio'],
      ['readyRadio', {ready: true}, 'resultRadio']
    ]) {
      const step = h.state.step;
      for (const p of [h, a]) p.send(type, {...fields, step});
      await all(s => s.g.phase === phase || (type === 'readyRadio' && s.g.phase === 'finished'));
    }
    assert.equal(h.game.wins, a.game.wins);
    assert.equal(h.game.losses, a.game.losses);
    assert.deepEqual(h.game.result, a.game.result);
    assert.equal(h.game.wins, wins + Number(h.game.result.success));
    assert.equal(h.game.losses, losses + Number(!h.game.result.success));
    assert.equal(h.game.shield, shield && !h.game.result.saved);
    assert.equal(h.game.phase === 'finished', Math.max(h.game.wins, h.game.losses) === 3);
    if (h.game.phase === 'resultRadio') {
      h.send('nextRadio');
      await all(s => ['signalRadio', 'finished'].includes(s.g.phase));
    }
  }
  assert.equal(h.game.phase, 'finished');
  assert.equal(Math.max(h.game.wins, h.game.losses), 3);
  await a.denied('restart');
  h.send('restart');
  await all(s => !s.g && s.mode === 'radio' && s.code === code);
  h.send('start');
  await all(s => s.g?.phase === 'signalRadio');
  for (const p of [h, a]) {
    assert.equal(p.game.number, 1);
    assert.equal(p.game.shield, true);
    assert.equal(p.game.wins + p.game.losses, 0);
    assert.deepEqual(p.game.signals, {});
    assert.deepEqual(p.game.shifts, {});
    assert.equal(p.game.result, null);
  }
});
