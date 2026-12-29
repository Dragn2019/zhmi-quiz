import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startBongo, viewBongo, actBongo, tickBongo } from './bongo.js';

const packs = JSON.parse(readFileSync(new URL('./bongo.json', import.meta.url), 'utf8'));
const person = id => ({ id, online: true, score: 77, token: 'secret-' + id });
const room = n => ({
  people: Array.from({ length: n }, (_, i) => person('p' + i)),
  host: 'p0', g: null, bongoLong: false
});
const watch = (r, id) => r.people.push({ ...person(id), spectator: true, score: 0 });
const view = (r, id = r.host, now = 0) => viewBongo(r, id, now);
const act = (r, id, type, data = {}, now = 0) => actBongo(r, id, { type, ...data }, now);
const next = r => act(r, r.host, 'nextBongo');
const vote = (r, id, index, bis = false) => act(r, id, 'pickBongo', { index, bis });
const voters = r => r.people.filter(p => view(r, p.id).canVote).map(p => p.id);
const answer = (r, id, task, ...lines) => act(r, id, 'answerBongo', { id: task.id, lines });
const fresh = (n = 4) => {
  const r = room(n);
  startBongo(r, 0);
  return r;
};
function deny(r, ...args) {
  const before = structuredClone(r);
  assert.throws(() => act(r, ...args));
  assert.deepEqual(r, before);
}
function submitAll(r, backup = false) {
  const final = r.g.round === 3;
  for (const id of r.g.players) {
    for (const task of view(r, id).tasks) {
      if (task.lines) continue;
      if (backup) act(r, id, 'answerBongo', { id: task.id, backup: true });
      else if (final) answer(r, id, task, 'раз', 'два', 'три · ' + id);
      else answer(r, id, task, 'ответ · ' + id);
    }
  }
}
function lastRound(r) {
  while (r.g.round < 3) next(r);
  assert.equal(view(r).phase, 'writeBongo');
}

function openVote(r) {
  const { prompt, cues } = view(r);
  assert.equal(view(r).phase, 'promptBongo');
  assert.ok(!('options' in view(r)));
  next(r);
  const first = view(r);
  assert.equal(first.phase, 'previewBongo');
  assert.equal(first.options.length, 1);
  assert.equal(first.clockMs, first.round === 3 ? 3500 : 1800);
  next(r);
  const both = view(r);
  assert.equal(both.phase, 'secondBongo');
  assert.equal(both.options.length, 2);
  assert.deepEqual(both.options[0], first.options[0]);
  assert.equal(both.clockMs, first.clockMs);
  next(r);
  const g = view(r);
  assert.equal(g.phase, 'voteBongo');
  assert.equal(g.clockMs, 20_000);
  assert.equal(g.prompt, prompt);
  assert.deepEqual(g.options, both.options);
  for (const stage of [first, both, g]) assert.deepEqual(stage.cues, cues);
}

test('The full deck has 240 graded, unique cards, distinct spare lines and complete bot triples', () => {
  assert.deepEqual(Object.keys(packs).sort(), ['absurd', 'chat', 'classic', 'night']);
  const unique = new Set();
  for (const pack of Object.values(packs)) {
    for (const level of ['easy', 'medium', 'final']) {
      const final = level === 'final';
      assert.equal(pack[level].length, final ? 12 : 24);
      for (const [q, ...lines] of pack[level]) {
        assert.ok(q.trim());
        unique.add(q.trim().toLowerCase());
        if (final) {
          const labels = lines.pop();
          assert.ok(Array.isArray(labels) && labels.length === 3);
          assert.ok(labels.every(label => typeof label === 'string' && label.trim()));
        }
        assert.equal(lines.length, final ? 3 : 2);
        if (!final) assert.notEqual(lines[0], lines[1]);
        assert.ok(lines.every(line => line.trim() && line.length <= (final ? 60 : 100)));
      }
    }
  }
  assert.equal(unique.size, 240);
});

test('Starting requires an active host and 3–8 writers, with no category settings', () => {
  for (const n of [2, 9]) assert.throws(() => startBongo(room(n)));
  const r = room(4);
  assert.equal(view(r), null);
  assert.equal(tickBongo(r, 0), false);
  r.people[0].online = false;
  assert.throws(() => startBongo(r));
  r.people[0].online = true;
  r.people[3].online = false;
  watch(r, 'watch');
  r.bongoLong = true;
  startBongo(r, 0);
  assert.throws(() => startBongo(r));
  assert.deepEqual(view(r).players, ['p0', 'p1', 'p2']);
  assert.ok(r.people.every(p => p.score === 0));
  assert.equal(view(r).remainingMs, 180_000);
  assert.deepEqual(view(r, 'watch').tasks, []);
  assert.deepEqual(view(r, 'p3').tasks, []);
  lastRound(r);
  assert.equal(view(r).clockMs, 210_000);
});

test('Each writer has two private assignments and two opponents, even across a reload', () => {
  for (let n = 3; n <= 8; n++) {
    const r = fresh(n);
    for (let round = 1; round <= 2; round++) {
      const byPrompt = new Map(), taskIds = new Set();
      assert.equal(view(r).round, round);
      for (const id of view(r).players) {
        const { tasks } = view(r, id);
        assert.equal(tasks.length, 2);
        assert.notEqual(tasks[0].prompt, tasks[1].prompt);
        for (const task of tasks) {
          taskIds.add(task.id);
          const writers = byPrompt.get(task.prompt) ?? [];
          writers.push(id);
          byPrompt.set(task.prompt, writers);
          assert.deepEqual(Object.keys(task).sort(), ['backup', 'id', 'lines', 'prompt']);
          assert.equal(task.lines, null);
          answer(r, id, task, 'Записка ' + id);
        }
        if (id === r.host) {
          assert.deepEqual(view(r).ready, [id]);
          assert.ok(!JSON.stringify(view(r, 'p1')).includes('Записка'));
          Object.assign(r, JSON.parse(JSON.stringify(r)));
          assert.equal(view(r).tasks[0].lines[0], 'Записка ' + id);
        }
      }
      assert.equal(byPrompt.size, n);
      assert.equal(taskIds.size, n * 2);
      assert.ok([...byPrompt.values()].every(ids => ids.length === 2));
      assert.equal(new Set([...byPrompt.values()].map(ids => ids.join('/'))).size, n);
      openVote(r);
      while (r.g.phase !== 'boardBongo') next(r);
      assert.equal(view(r).clockMs, 4_500);
      next(r);
    }
  }
});

test('The server rejects forged assignments, duplicate submissions and invalid bodies', () => {
  const r = fresh();
  const task = view(r).tasks[0];
  const id = task.id;
  watch(r, 'watch');
  deny(r, 'p1', 'answerBongo', { id, lines: ['чужой'] });
  deny(r, 'watch', 'answerBongo', { id, backup: true });
  deny(r, r.host, 'answerBongo', { id, backup: 'true' });
  deny(r, r.host, 'answerBongo', { id, lines: ['а'], backup: true });
  for (const lines of ['а', [1], [], ['а', 'б'], ['\n\u200b '], ['я'.repeat(101)]]) {
    deny(r, r.host, 'answerBongo', { id, lines });
  }
  answer(r, r.host, task, '   вот\n  так   ');
  assert.deepEqual(view(r).tasks[0].lines, ['вот так']);
  deny(r, r.host, 'answerBongo', { id, lines: ['дважды'] });
  deny(r, r.host, 'pickBongo', { index: 0 });
  deny(r, 'stranger', 'nextBongo');
  deny(r, 'p1', 'nextBongo');
  deny(r, 'p1', 'pauseBongo');
});

test('Question and both previews expose only the current lines and reject premature votes', () => {
  for (const final of [false, true]) {
    const r = fresh(5);
    if (final) lastRound(r);
    watch(r, 'watch');
    submitAll(r);
    const duel = r.g.duels[0];
    let now = 0;
    for (const [i, stage] of ['promptBongo', 'previewBongo', 'secondBongo'].entries()) {
      const state = view(r, 'watch', now);
      assert.equal(state.phase, stage);
      assert.equal(state.prompt, duel.prompt);
      assert.equal(state.remainingMs, state.clockMs);
      if (i === 0) {
        assert.ok(state.clockMs >= 2800 && state.clockMs <= 5000);
        assert.ok(!('options' in state));
      } else {
        assert.equal(state.clockMs, final ? 3500 : 1800);
        assert.deepEqual(state.options, duel.options.slice(0, i).map(o => ({ lines: o.lines })));
      }
      for (const key of ['canVote', 'duels', 'votes', 'voted', 'mine', 'tasks', 'total', 'reason']) {
        assert.ok(!(key in state));
      }
      for (const id of [...r.g.players, 'watch']) {
        assert.deepEqual(view(r, id, now), state);
        deny(r, id, 'pickBongo', { index: 0, bis: true }, now);
      }
      assert.ok(!r.g.bisUsed.length);
      act(r, r.host, 'pauseBongo', {}, now + 300);
      Object.assign(r, JSON.parse(JSON.stringify(r)));
      now += 10_000;
      assert.equal(tickBongo(r, now), false);
      assert.equal(view(r, 'watch', now).remainingMs, state.clockMs - 300);
      act(r, r.host, 'pauseBongo', {}, now);
      now += state.clockMs - 300;
      assert.equal(tickBongo(r, now - 1), false);
      assert.equal(tickBongo(r, now), true);
    }
    const ballot = view(r, 'watch', now);
    assert.ok(ballot.canVote);
    assert.equal(ballot.remainingMs, 20_000);
    assert.equal(tickBongo(r, now + 19_999), false);
    assert.equal(tickBongo(r, now + 20_000), true);
    assert.equal(view(r).phase, 'revealBongo');
  }
});

test('Older saved finals still get usable cues for writing, voting and revealing', () => {
  const r = fresh(3);
  lastRound(r);
  r.g.duels.forEach(d => delete d.cues);
  const expected = ['Строка 1', 'Строка 2', 'Строка 3'];
  assert.deepEqual(view(r).tasks[0].cues, expected);
  submitAll(r);
  assert.deepEqual(view(r).cues, expected);
  openVote(r);
  next(r);
  assert.deepEqual(view(r).cues, expected);
});

test('Anonymous voting, late spectators, disconnected votes, bonus ownership and score reveal', () => {
  const r = fresh();
  submitAll(r);
  openVote(r);
  watch(r, 'late');
  const g = view(r, 'late');
  assert.equal(g.phase, 'voteBongo');
  assert.equal(g.clockMs, 20_000);
  assert.equal(g.total, 3);
  assert.ok(g.canVote);
  assert.ok(!('reason' in g || 'tasks' in g || 'ready' in g || 'duels' in g));
  assert.ok(g.options.every(o => Object.keys(o).join() === 'lines'));
  const authors = r.people.filter(p => !view(r, p.id).canVote);
  assert.equal(authors.length, 2);
  for (const { id } of authors) deny(r, id, 'pickBongo', { index: 0 });
  for (const index of ['0', -1, 2, null, 0.1]) deny(r, 'late', 'pickBongo', { index });
  deny(r, 'late', 'pickBongo', { index: 0, bis: 1 });
  vote(r, 'late', 0, true);
  deny(r, 'late', 'pickBongo', { index: 1 });
  assert.equal(view(r, 'late').mine, 0);
  assert.equal(view(r, 'late').bisAvailable, false);
  assert.equal(view(r).mine, null);
  assert.equal(view(r).voted, 1);
  assert.ok(view(r).options.every(o => Object.keys(o).length === 1));
  assert.ok(r.people.every(p => p.score === 0));
  r.people.at(-1).online = false;
  assert.equal(view(r).total, 3);
  for (const id of voters(r)) vote(r, id, 0);
  const result = view(r);
  assert.equal(result.phase, 'revealBongo');
  assert.equal(result.reason, 'sweep');
  assert.equal(result.canVote, false);
  assert.equal(result.options[0].points, 1350);
  assert.deepEqual(result.options[0].bis, ['late']);
  assert.equal(result.options[0].voters.length, 3);
  assert.equal(result.options[1].points, 0);
  assert.equal(r.people.find(p => p.id === result.options[0].author).score, 1350);
  next(r);
  openVote(r);
  r.people.at(-1).online = true;
  deny(r, 'late', 'pickBongo', { index: 1, bis: true });
  vote(r, 'late', 1);
});

test('Distinct automatic replies, half points, ties and proportional awards', () => {
  const r = fresh();
  submitAll(r, true);
  openVote(r);
  const [a, b] = voters(r);
  vote(r, a, 0, true);
  vote(r, b, 1);
  const g = view(r);
  assert.equal(g.reason, 'tie');
  assert.ok(g.options.every(o => o.backup));
  assert.notDeepEqual(g.options[0].lines, g.options[1].lines);
  assert.deepEqual(g.options.map(o => o.points), [325, 250]);
  while (r.g.round < 2) next(r);
  submitAll(r);
  openVote(r);
  watch(r, 'late');
  voters(r).forEach((id, i) => vote(r, id, i === 0 ? 1 : 0));
  assert.equal(view(r).reason, 'win');
  assert.deepEqual(view(r).options.map(o => o.points), [1333, 667]);
});

test('A departing judge only closes a ballot with votes, and never during a pause', () => {
  const r = fresh();
  submitAll(r);
  openVote(r);
  const [a, b] = voters(r);
  const other = r.people.find(p => p.id === b);
  other.online = false;
  assert.equal(view(r, a).total, null);
  assert.equal(tickBongo(r, 100), false);
  other.online = true;
  vote(r, a, 0);
  act(r, r.host, 'pauseBongo', {}, 200);
  other.online = false;
  assert.equal(tickBongo(r, 500), false);
  other.online = true;
  act(r, r.host, 'pauseBongo', {}, 600);
  other.online = false;
  assert.equal(tickBongo(r, 700), true);
  assert.equal(view(r).reason, 'win');
  assert.equal(view(r).total, 1);
  assert.equal(view(r).options[0].points, 1000);
});

test('Skipped, matching and missing answers cannot cause a second award', () => {
  const r = fresh(3);
  const first = view(r).tasks[0];
  answer(r, r.host, first, 'один');
  const both = view(r).tasks[1].prompt;
  for (const id of r.g.players) {
    const task = view(r, id).tasks.find(t => t.prompt === both);
    if (task) answer(r, id, task, id === r.host ? 'Ёлка  гори' : 'елка гори');
  }
  next(r);
  const seen = [];
  while (r.g.phase !== 'boardBongo') {
    assert.equal(view(r).phase, 'promptBongo');
    assert.ok(!('options' in view(r)));
    next(r);
    const g = view(r);
    assert.equal(g.phase, 'revealBongo');
    seen.push(g.reason);
    if (g.reason === 'miss') {
      assert.deepEqual(g.options.find(o => !o.lines.length).lines, []);
      assert.equal(g.options.find(o => o.lines.length).points, 500);
    }
    deny(r, r.host, 'pickBongo', { index: 0 });
    next(r);
  }
  assert.deepEqual(seen.sort(), ['empty', 'miss', 'same']);
  assert.deepEqual(r.people.map(p => p.score), [500, 0, 0]);
});

test('Only the host can pause. Timers resume on the server, including after a reload', () => {
  const r = fresh();
  assert.equal(tickBongo(r, 89_999), false);
  act(r, r.host, 'pauseBongo', {}, 89_000);
  assert.ok(view(r).paused);
  deny(r, r.host, 'nextBongo');
  deny(r, r.host, 'answerBongo', { id: view(r).tasks[0].id, backup: true });
  Object.assign(r, JSON.parse(JSON.stringify(r)));
  assert.equal(tickBongo(r, 500_000), false);
  assert.equal(view(r, r.host, 500_000).remainingMs, 1_000);
  act(r, r.host, 'pauseBongo', {}, 500_000);
  deny(r, r.host, 'nextBongo', {}, 501_000);
  assert.equal(tickBongo(r, 500_999), false);
  assert.equal(tickBongo(r, 501_000), true);
  assert.equal(view(r).phase, 'promptBongo');
  const time = 501_000 + view(r).clockMs;
  assert.equal(tickBongo(r, time), true);
  assert.equal(view(r).clockMs, 8_000);
  assert.equal(tickBongo(r, time + 8_000), true);
  assert.equal(view(r).number, 2);
  const playing = fresh();
  submitAll(playing);
  openVote(playing);
  assert.equal(tickBongo(playing, 20_000), true);
  assert.equal(view(playing).reason, 'none');
  assert.ok(view(playing).options.every(o => o.points === 0));
});

test('Final duels compare triples and face adjacent ranks, from the last place to the leaders', () => {
  const cards = new Map(Object.values(packs).flatMap(pack => pack.final).map(card => [card[0], card]));
  for (let n = 3; n <= 8; n++) {
    const r = fresh(n);
    r.people.forEach((p, i) => p.score = [6, 3, 5, 8, 2, 1, 7, 4][i]);
    const rank = r.people.slice().sort((a, b) => a.score - b.score).map(p => p.id);
    if (n % 2) rank.unshift('bot');
    lastRound(r);
    const g = view(r);
    assert.equal(g.clockMs, 105_000);
    assert.equal(g.count, Math.ceil(n / 2));
    const id = g.tasks[0].id;
    deny(r, r.host, 'answerBongo', { id, backup: true });
    deny(r, r.host, 'answerBongo', { id, lines: ['а'] });
    deny(r, r.host, 'answerBongo', { id, lines: ['а', 'б', 'в'.repeat(61)] });
    assert.ok(g.players.every(id => view(r, id).tasks.length === 1));
    const labels = new Map(g.players.map(id => {
      const task = view(r, id).tasks[0];
      assert.equal(task.cues.length, 3);
      if (cards.get(task.prompt)[4]) assert.deepEqual(task.cues, cards.get(task.prompt)[4]);
      return [task.prompt, task.cues];
    }));
    submitAll(r);
    const writers = [];
    for (let i = 1; i <= g.count; i++) {
      assert.equal(view(r).number, i);
      assert.deepEqual(view(r).cues, labels.get(view(r).prompt));
      openVote(r);
      assert.equal(view(r).total, n % 2 ? null : n - 2);
      assert.ok(view(r).options.every(o => o.lines.length === 3 && !o.author));
      for (const id of voters(r)) vote(r, id, 1);
      const result = view(r);
      assert.equal(result.phase, 'revealBongo');
      assert.deepEqual(result.cues, labels.get(result.prompt));
      assert.equal(result.total, result.voted);
      assert.equal(result.options[1].points, result.voted === 1 ? 3000 : 3600);
      const pair = result.options.map(o => o.author);
      assert.deepEqual(new Set(pair), new Set(rank.splice(0, 2)));
      const bot = result.options.find(o => o.author === 'bot');
      if (bot) assert.deepEqual(bot.lines, cards.get(result.prompt).slice(1, 4));
      writers.push(...pair);
      next(r);
    }
    assert.deepEqual(writers.sort(), [...g.players, ...(n % 2 ? ['bot'] : [])].sort());
    assert.equal(view(r).phase, 'finished');
    assert.equal(view(r).remainingMs, 0);
    assert.equal(tickBongo(r, 500_000), false);
    deny(r, r.host, 'nextBongo');
    deny(r, r.host, 'pauseBongo');
  }
});

const prompts = r => new Set(r.g.players.flatMap(id => view(r, id).tasks.map(t => t.prompt)));

test('Retired card indices are discarded and the first three duels cannot repeat the adult source', () => {
  const r = room(8);
  r.bongoHistory = { 'newyear/medium': [1], 'chat/easy': [1, 2, 3] };
  for (let i = 0; i < 36; i++) {
    r.people = room(3 + i % 6).people;
    startBongo(r, 0);
    if (i === 0) {
      assert.ok(!('newyear/medium' in r.bongoHistory));
      assert.equal(Object.values(r.bongoHistory).flat().length, 3);
    }
    for (const level of ['easy', 'medium', 'final']) {
      const first = r.g.duels.slice(0, 3);
      assert.ok(first.filter(d => packs.night[level].some(([q]) => d.prompt === q)).length <= 1);
      while (!['boardBongo', 'finished'].includes(r.g.phase)) next(r);
      if (r.g.phase === 'boardBongo') next(r);
    }
    r.g = null;
  }
});

test('One automatic rotation covers 96 / 96 / 48 distinct cards, including across saved games', () => {
  const r = room(8);
  const history = { easy: new Set(), medium: new Set(), final: new Set() };
  for (let i = 0; i < 12; i++) {
    // Older rooms might still carry a removed setting. It must do nothing.
    r.bongoPack = i % 2 ? 'newyear' : 'retired';
    startBongo(r, 0);
    for (const level of Object.keys(history)) {
      assert.equal(view(r).phase, 'writeBongo');
      assert.ok(!('bongoPack' in view(r) || 'bongoHistory' in view(r)));
      const hand = prompts(r);
      assert.equal(hand.size, level === 'final' ? 4 : 8);
      for (const pack of Object.values(packs)) {
        assert.equal(pack[level].filter(([q]) => hand.has(q)).length, hand.size / 4);
      }
      for (const q of hand) history[level].add(q);
      while (!['boardBongo', 'finished'].includes(r.g.phase)) next(r);
      if (r.g.phase === 'boardBongo') next(r);
    }
    assert.equal(r.g.phase, 'finished');
    r.g = null;
    Object.assign(r, JSON.parse(JSON.stringify(r)));
  }
  assert.deepEqual(Object.values(history).map(seen => seen.size), [96, 96, 48]);
});

test('Existing history survives an uneven boundary, with no duplicate even within the reset hand', () => {
  const r = room(7);
  r.bongoHistory = {};
  const remaining = [];
  for (const [name, pack] of Object.entries(packs)) {
    r.bongoHistory[name + '/easy'] = pack.easy.slice(1).map((_, i) => i + 1);
    remaining.push(pack.easy[0][0]);
  }
  startBongo(r, 0);
  assert.equal(prompts(r).size, 7);
  next(r);
  const first = [];
  for (let i = 0; i < 4; i++) {
    assert.equal(view(r).phase, 'promptBongo');
    first.push(view(r).prompt);
    next(r);
    next(r);
  }
  assert.deepEqual(first.sort(), remaining.sort());
  assert.equal(Object.values(r.bongoHistory).flat().length, 3);
});
