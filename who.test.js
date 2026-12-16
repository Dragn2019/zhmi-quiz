import test from 'node:test';
import assert from 'node:assert/strict';
import { startWho, actWho, presenceWho, tickWho, viewWho } from './who.js';

const pack = Array.from({ length: 100 }, (_, i) => ({ q: 'Synthetic ' + i, cat: i % 4 }));
const room = () => ({
  host: 'h', g: null, people: ['h', 'a', 'b', 'c'].map(id => ({
    id, score: 60, online: true, token: 'private'
  }))
});

function setup(revealVotes = false) {
  const r = room();
  r.revealVotes = revealVotes;
  startWho(r, pack);
  const act = (id, type, target, time = 0) => actWho(r, id, { type, id: target }, time);
  const deny = (...args) => {
    const before = structuredClone(r);
    assert.throws(() => act(...args));
    assert.deepEqual(r, before);
  };
  return {
    r, deny, act,
    online(id, state) { r.people.find(p => p.id === id).online = state; },
    state: (id = 'h', time = 0) => viewWho(r, id, time),
    host: (type, time) => act('h', type, null, time),
    vote: (id, target, time) => act(id, 'nominate', target, time)
  };
}

test('Who validates the pack, host and online minimum before changing the room', () => {
  const r = room();
  assert.equal(viewWho(r, 'h'), null);
  assert.equal(tickWho(r), false);
  assert.equal(presenceWho(r), false);
  for (const invalid of [null, pack.slice(1), [null, ...pack.slice(1)],
    [pack[4], ...pack.slice(1)], [{ q: ' ', cat: 0 }, ...pack.slice(1)],
    [{ q: 'wrong quota', cat: 1 }, ...pack.slice(1)]]) {
    assert.throws(() => startWho(r, invalid));
  }
  r.people[0].online = false;
  assert.throws(() => startWho(r, pack));
  r.people[0].online = true;
  r.people[2].online = r.people[3].online = false;
  assert.throws(() => startWho(r, pack));
  assert.equal(r.g, null);
  assert.ok(r.people.every(p => p.score === 60));
  r.people[2].online = true;
  startWho(r, pack);
  assert.equal(viewWho(r, 'a').revealVotes, false);
  assert.ok(r.people.every(p => !p.score));
  assert.throws(() => startWho(r, pack));
});

test('Who hides other choices including from host, restores votes, and handles a tie', () => {
  const { r, state, deny, host, vote } = setup();
  deny('h', 'tally');
  deny('h', 'nextWho');
  deny('a', 'nominate', 'a');
  deny('stranger', 'nominate', 'a');
  for (const target of [null, 'missing', '__proto__', ['b'], 0]) deny('a', 'nominate', target);
  vote('a', 'h');
  vote('b', 'h');
  vote('c', 'a');
  deny('a', 'nominate', 'c');
  deny('b', 'tally');
  deny('c', 'skipWho');
  const hidden = state();
  assert.equal(hidden.mine, null);
  assert.deepEqual(hidden.voted, ['a', 'b', 'c']);
  assert.deepEqual(hidden.results, []);
  assert.deepEqual(hidden.awards, []);
  assert.deepEqual(hidden.leaders, []);
  assert.equal(state('a').mine, 'h');
  assert.equal(state('c').mine, 'a');
  // Host view must stay identical even if all other targets were different.
  const different = structuredClone(r);
  for (const v of different.g.ballots) v.target = v.id === 'a' ? 'b' : 'a';
  assert.deepEqual(viewWho(different, 'h', 0), hidden);
  for (const key of ['deck', 'ballots', 'totals', 'whoUsed']) assert.ok(!(key in hidden));
  assert.ok(!JSON.stringify(hidden).includes('private'));
  Object.assign(r, JSON.parse(JSON.stringify(r)));
  assert.equal(state('a').mine, 'h');
  vote('h', 'a');
  assert.equal(state().phase, 'defend');
  assert.deepEqual(state().leaders, ['h', 'a']);
  assert.deepEqual(state().results.map(p => p.total), [2, 2, 0, 0]);
  assert.ok(state().results.every(p => p.voters === null));
  assert.deepEqual(state().awards, []);
  deny('h', 'tally');
  deny('h', 'skipWho');
  deny('h', 'nominate', 'b');
  for (const action of ['pauseClock', 'nextWho', 'resumeClock', 'endWho']) deny('a', action);
  host('endWho');
  assert.equal(state().phase, 'finished');
  assert.deepEqual(state().results, []);
  assert.deepEqual(state().awards, [0, 1, 2, 3].map(cat => cat === hidden.cat ?
    { cat, total: 2, leaders: ['h', 'a'] } : { cat, total: 0, leaders: [] }));
  assert.ok(r.people.every(p => !p.score));
  assert.equal(tickWho(r, 30_000), false);
  deny('h', 'endWho');
});

test('Who reveals voters only in named mode and pauses/resumes an authoritative 20s timer', () => {
  const { r, state, vote, host, deny } = setup(true);
  vote('h', 'a', 100);
  vote('b', 'a', 200);
  assert.deepEqual(state('c').results, []);
  vote('a', 'h', 300);
  vote('c', 'a', 400);
  assert.deepEqual(state('c', 400).results[0], { id: 'a', total: 3, voters: ['h', 'b', 'c'] });
  assert.equal(state('c', 400).remainingMs, 20_000);
  assert.equal(state('c', 2_400).remainingMs, 18_000);
  deny('h', 'resumeClock');
  host('pauseClock', 7_400);
  deny('h', 'pauseClock');
  Object.assign(r, JSON.parse(JSON.stringify(r)));
  assert.equal(state('a', 100_000).paused, true);
  assert.equal(state('a', 100_000).remainingMs, 13_000);
  assert.equal(tickWho(r, 100_000), false);
  host('resumeClock', 100_000);
  assert.equal(state('b', 102_000).remainingMs, 11_000);
  assert.equal(tickWho(r, 112_999), false);
  deny('h', 'pauseClock', null, 113_000);
  assert.equal(tickWho(r, 113_000), true);
  assert.equal(tickWho(r, 113_000), false);
  assert.equal(state().number, 2);
  assert.equal(state().phase, 'nominate');
  assert.deepEqual(state().voted, []);
  assert.equal(state('a').mine, null);
  assert.deepEqual(state().results, []);
});

test('Who preserves the participant list across dropouts, supports reconnect and early tally', () => {
  const { r, online, host, state, deny, vote } = setup();
  online('b', false);
  deny('b', 'nominate', 'h');
  vote('a', 'b');
  online('b', true);
  vote('b', 'a');
  vote('h', 'b');
  assert.equal(state().phase, 'nominate');
  online('c', false);
  assert.equal(presenceWho(r, 1_000), true);
  assert.equal(presenceWho(r, 1_000), false);
  assert.deepEqual(state().leaders, ['b']);
  host('nextWho', 2_000);
  online('c', true);
  assert.deepEqual(state().participants, ['h', 'a', 'b']);
  deny('c', 'nominate', 'h');
  deny('a', 'nominate', 'c');
  online('b', false);
  online('c', false);
  vote('h', 'a');
  vote('a', 'h');
  assert.equal(state().phase, 'defend');
  host('nextWho');
  assert.deepEqual(state().participants, ['h', 'a', 'b', 'c']);
  online('a', false);
  vote('h', 'a');
  assert.equal(presenceWho(r), false);
  assert.equal(state().phase, 'nominate');
  online('c', true);
  vote('c', 'h');
  assert.equal(state().phase, 'defend');
  host('nextWho');
  vote('c', 'h');
  host('tally');
  assert.deepEqual(state().leaders, ['h']);
});

test('Who counts all received votes by category, excludes skipped ballots, ends after 15', () => {
  const { r, state, host, vote } = setup();
  const totals = [0, 0, 0, 0];
  for (let n = 1; n <= 15; n++) {
    assert.equal(state().number, n);
    assert.equal(state().count, 15);
    if (n === 5 || n === 9) {
      vote('b', 'h');
      host('skipWho');
      continue;
    }
    vote('h', 'c');
    vote('b', 'c');
    vote('c', 'h');
    vote('a', 'h');
    totals[state().cat] += 2;
    assert.equal(tickWho(r, 20_000), true);
  }
  assert.equal(state().phase, 'finished');
  assert.equal(state().number, 15);
  assert.deepEqual(state().awards, totals.map((total, cat) => ({ cat, total, leaders: ['h', 'c'] })));
});

test('Who uses all 100 cards before recycling even after early restarts, with balanced draws', () => {
  const r = room();
  const cycle = new Set();
  let last;
  for (const length of [1, 3, 5, 6, 8, 2, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15]) {
    r.g = null;
    startWho(r, pack);
    const party = new Set(), counts = [0, 0, 0, 0];
    for (let i = 0; i < length; i++) {
      const { prompt, cat } = viewWho(r, 'h');
      if (cycle.size === 100) cycle.clear();
      assert.notEqual(prompt, last);
      assert.ok(!cycle.has(prompt) && !party.has(prompt));
      party.add(prompt);
      cycle.add(prompt);
      last = prompt;
      counts[cat]++;
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
      if (i + 1 < length || length === 15) actWho(r, 'h', { type: 'skipWho' });
    }
    if (length === 15) {
      const result = viewWho(r, 'a');
      assert.equal(result.phase, 'finished');
      assert.ok(result.awards.every(row => row.total === 0 && !row.leaders.length));
    }
  }
});
