import test from 'node:test';
import assert from 'node:assert/strict';
import { startWho, actWho, presenceWho, tickWho, viewWho, migrateWho } from './who.js';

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
  const act = (id, type, value, time = 0) => actWho(r, id,
    type === 'judgeWho' ? { type, believe: value } : { type, id: value }, time);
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
    vote: (id, target, time) => act(id, 'nominate', target, time),
    judge: (id, believe, time) => act(id, 'judgeWho', believe, time)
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

test('Who hides choices, restores ballots, confines runoff to tied leaders and counts only initial votes', () => {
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
  assert.equal(state().phase, 'runoff');
  assert.deepEqual(state().leaders, ['h', 'a']);
  assert.deepEqual(state().candidates, ['h', 'a']);
  assert.deepEqual(state().eligible, ['b', 'c']);
  assert.equal(state().mine, null);
  assert.deepEqual(state().voted, []);
  assert.equal(state().clockMs, 0);
  assert.equal(tickWho(r, 100_000), false);
  assert.deepEqual(state().results.map(p => p.total), [2, 2, 0, 0]);
  assert.ok(state().results.every(p => p.voters === null));
  deny('h', 'nominate', 'a');
  deny('h', 'tally');
  deny('a', 'nominate', 'h');
  deny('b', 'nominate', 'c');
  vote('b', 'a');
  deny('b', 'nominate', 'h');
  assert.equal(state('b').mine, 'a');
  assert.equal(state().mine, null);
  assert.deepEqual(state().results.map(p => p.total), [2, 2, 0, 0]);
  Object.assign(r, JSON.parse(JSON.stringify(r)));
  vote('c', 'a');
  assert.equal(state().phase, 'defend');
  assert.deepEqual(state().leaders, ['a']);
  assert.equal(state().byLot, false);
  assert.deepEqual(state().results, [
    { id: 'a', total: 2, voters: null }, { id: 'h', total: 0, voters: null }
  ]);
  assert.deepEqual(state().awards, []);
  deny('h', 'tally');
  deny('h', 'skipWho');
  deny('h', 'endWho');
  deny('h', 'nominate', 'b');
  for (const action of ['pauseClock', 'nextWho', 'resumeClock', 'endWho']) deny('a', action);
  host('nextWho');
  assert.equal(tickWho(r, 12_000), true);
  host('endWho');
  assert.equal(state().phase, 'finished');
  assert.deepEqual(state().results, []);
  assert.deepEqual(state().awards, [0, 1, 2, 3].map(cat => cat === hidden.cat ?
    { cat, total: 2, leaders: ['h', 'a'] } : { cat, total: 0, leaders: [] }));
  assert.ok(r.people.every(p => !p.score));
  assert.equal(tickWho(r, 30_000), false);
  deny('h', 'endWho');
});

test('Who lets all vote when everyone ties and draws lots only within the second tie', () => {
  const { r, state, deny, vote, host, judge } = setup(true);
  vote('h', 'a');
  vote('a', 'b');
  vote('b', 'c');
  vote('c', 'h');
  assert.equal(state().phase, 'runoff');
  assert.deepEqual(state().eligible, ['h', 'a', 'b', 'c']);
  assert.deepEqual(state().candidates, state().eligible);
  assert.deepEqual(state().results.map(p => p.voters), [['c'], ['h'], ['a'], ['b']]);
  deny('h', 'nominate', 'h');
  vote('h', 'a');
  vote('a', 'h');
  vote('b', 'h');
  assert.deepEqual(state().results.map(p => p.voters), [['c'], ['h'], ['a'], ['b']]);
  vote('c', 'a');
  const [speaker] = state().leaders;
  assert.equal(state().phase, 'defend');
  assert.ok(['h', 'a'].includes(speaker));
  assert.equal(state().byLot, true);
  assert.deepEqual(state().results.map(p => p.voters), [['a', 'b'], ['h', 'c'], [], []]);
  Object.assign(r, JSON.parse(JSON.stringify(r)));
  host('nextWho');
  assert.deepEqual(state().leaders, [speaker]);
  for (const id of state().eligible) judge(id, true);
  assert.equal(state().phase, 'outcome');
  assert.deepEqual(state().leaders, [speaker]);
  assert.equal(r.people.find(p => p.id === speaker).score, 2);
  host('nextWho');
  assert.equal(state().byLot, false);
  assert.deepEqual(state().leaders, []);
});

test('Who runs the 20s, 12s and 6s clocks and only pauses defense and outcome', () => {
  const { r, state, vote, host, deny } = setup(true);
  vote('h', 'a', 100);
  vote('b', 'a', 200);
  assert.deepEqual(state('c').results, []);
  vote('a', 'h', 300);
  vote('c', 'a', 400);
  assert.deepEqual(state('c', 400).results[0], { id: 'a', total: 3, voters: ['h', 'b', 'c'] });
  assert.equal(state().clockMs, 20_000);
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
  assert.equal(state().phase, 'verdict');
  assert.equal(state().clockMs, 12_000);
  assert.deepEqual(state().eligible, ['h', 'b', 'c']);
  assert.equal(state('b', 124_000).remainingMs, 1_000);
  for (const action of ['pauseClock', 'resumeClock', 'nextWho', 'endWho', 'tally']) deny('h', action);
  deny('c', 'judgeWho', true, 125_000);
  assert.equal(tickWho(r, 124_999), false);
  assert.equal(tickWho(r, 125_000), true);
  assert.equal(state().phase, 'outcome');
  assert.equal(state().clockMs, 6_000);
  assert.deepEqual(state().verdict, { yes: 0, no: 0, delta: 0 });
  host('pauseClock', 126_000);
  assert.equal(tickWho(r, 200_000), false);
  assert.equal(state('c', 200_000).remainingMs, 5_000);
  host('resumeClock', 200_000);
  assert.equal(tickWho(r, 204_999), false);
  assert.equal(tickWho(r, 205_000), true);
  assert.equal(state().number, 2);
  assert.equal(state().phase, 'nominate');
  assert.equal(state().verdict, null);
  assert.deepEqual(state().voted, []);
  assert.equal(state('a').mine, null);
  assert.deepEqual(state().results, []);
});

test('Who verdicts stay anonymous in named mode and score the defense exactly once', () => {
  const { r, state, deny, host, vote, judge } = setup(true);
  let score = 0;
  for (const [yes, no, delta] of [[1, 2, -1], [1, 1, 0], [2, 1, 2], [1, 0, 2], [0, 1, -1]]) {
    vote('a', 'h');
    host('tally');
    deny('a', 'judgeWho', true);
    host('nextWho');
    assert.equal(state().phase, 'verdict');
    assert.deepEqual(state().eligible, ['a', 'b', 'c']);
    assert.deepEqual(state().results, []);
    assert.deepEqual(state().voted, []);
    deny('h', 'judgeWho', true);
    for (const bad of [undefined, 'yes', [], 1, null]) deny('b', 'judgeWho', bad);
    const votes = [...Array(yes).fill(true), ...Array(no).fill(false)];
    judge('a', votes[0]);
    Object.assign(r, JSON.parse(JSON.stringify(r)));
    assert.equal(state('a').mine, votes[0] ? 'yes' : 'no');
    assert.equal(state('b').mine, null);
    assert.equal(state().verdict, null);
    assert.equal(r.people[0].score, score);
    const alternative = structuredClone(r);
    alternative.g.ballots[0].believe = !votes[0];
    assert.deepEqual(viewWho(alternative, 'h', 0), state('h'));
    deny('a', 'judgeWho', !votes[0]);
    if (votes.length >= 2) judge('b', votes[1]);
    if (votes.length === 3) judge('c', votes[2]);
    else assert.equal(tickWho(r, 12_000), true);
    assert.equal(state().phase, 'outcome');
    assert.equal(state('a').mine, null);
    assert.deepEqual(state().voted, []);
    assert.deepEqual(state().verdict, { yes, no, delta });
    assert.equal(presenceWho(r), false);
    deny('a', 'judgeWho', true);
    deny('h', 'tally');
    assert.equal(tickWho(r, r.g.deadline - 1), false);
    score += delta;
    assert.deepEqual(r.people.map(p => p.score), [score, 0, 0, 0]);
    host('nextWho');
    assert.equal(state().phase, 'nominate');
  }
});

test('Who preserves the participant list across dropouts, supports reconnect and early tally', () => {
  const { r, online, host, state, deny, vote, judge } = setup();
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
  judge('a', true, 2_100);
  judge('h', true, 2_200);
  assert.equal(state().phase, 'outcome');
  host('nextWho');
  online('c', true);
  assert.deepEqual(state().participants, ['h', 'a', 'b']);
  deny('c', 'nominate', 'h');
  deny('a', 'nominate', 'c');
  online('b', false);
  online('c', false);
  vote('h', 'a');
  vote('a', 'h');
  assert.equal(state().phase, 'runoff');
  assert.deepEqual(state().eligible, ['h', 'a', 'b']);
  vote('h', 'a');
  host('tally');
  assert.equal(state().phase, 'defend');
  host('nextWho');
  deny('c', 'judgeWho', true);
  judge('h', false);
  host('nextWho');
  assert.deepEqual(state().participants, ['h', 'a', 'b', 'c']);
  online('a', false);
  vote('h', 'a');
  assert.equal(presenceWho(r), false);
  assert.equal(state().phase, 'nominate');
  online('c', true);
  vote('c', 'h');
  assert.equal(state().phase, 'runoff');
  vote('c', 'h');
  assert.equal(state().phase, 'defend');
  host('nextWho');
  judge('c', true);
  host('nextWho');
  vote('c', 'h');
  host('tally');
  assert.deepEqual(state().leaders, ['h']);
});

test('Who can recover a runoff and close a verdict when the last eligible voter leaves', () => {
  const { r, online, host, state, vote, judge } = setup();
  for (const castFirst of [true, false]) {
    vote('h', 'a');
    vote('b', 'a');
    vote('a', 'h');
    vote('c', 'h');
    assert.deepEqual(state().eligible, ['b', 'c']);
    if (castFirst) vote('b', 'h');
    else online('b', false);
    online('c', false);
    assert.equal(presenceWho(r), true);
    if (!castFirst) {
      assert.equal(state().phase, 'runoff');
      assert.deepEqual(state().eligible, ['h', 'a', 'b', 'c']);
      vote('a', 'h');
      host('tally');
    }
    assert.equal(state().phase, 'defend');
    online('b', true);
    host('nextWho');
    judge('b', false);
    online('a', false);
    assert.equal(presenceWho(r, 100), true);
    assert.equal(state().phase, 'outcome');
    assert.deepEqual(state().verdict, { yes: 0, no: 1, delta: -1 });
    online('a', true);
    online('c', true);
    host('nextWho');
  }
});

test('Who counts all received votes by category, excludes skipped ballots, ends after 15', () => {
  const { r, state, host, vote } = setup();
  const totals = [0, 0, 0, 0];
  for (let n = 1; n <= 15; n++) {
    assert.equal(state().number, n);
    assert.equal(state().count, 15);
    if (n === 5) {
      vote('b', 'h');
      host('skipWho');
      continue;
    }
    vote('h', 'c');
    vote('b', 'c');
    vote('c', 'h');
    vote('a', 'h');
    vote('b', 'c');
    if (n === 9) {
      host('skipWho');
      continue;
    }
    vote('a', 'c');
    totals[state().cat] += 2;
    assert.equal(tickWho(r, 20_000), true);
    assert.equal(tickWho(r, 32_000), true);
    assert.equal(tickWho(r, 38_000), true);
  }
  assert.equal(state().phase, 'finished');
  assert.equal(state().number, 15);
  assert.deepEqual(state().awards, totals.map((total, cat) => ({ cat, total, leaders: ['h', 'c'] })));
});

test('Who doubles only defense points on questions 13–15 and leaves award votes unchanged', () => {
  const { r, host, state, vote, judge } = setup();
  for (let n = 1; n <= 11; n++) host('skipWho');
  let score = 0;
  for (const [number, multiplier, delta] of [[12, 1, 2], [13, 2, 4], [14, 2, -2], [15, 2, 0]]) {
    assert.equal(state().number, number);
    assert.equal(state().multiplier, multiplier);
    vote('a', 'h');
    host('tally');
    assert.equal(state().multiplier, multiplier);
    host('nextWho');
    assert.equal(state().multiplier, multiplier);
    judge('a', delta >= 0);
    if (!delta) judge('b', false);
    tickWho(r, 12_000);
    assert.equal(state().multiplier, multiplier);
    assert.equal(state().verdict.delta, delta);
    score += delta;
    assert.equal(r.people[0].score, score);
    host('nextWho');
  }
  assert.equal(state().phase, 'finished');
  assert.equal(state().awards.reduce((sum, row) => sum + row.total, 0), 4);
});

test('Who keeps separate deck histories when switching question packs', () => {
  const r = room();
  const other = pack.map((p, i) => ({ q: 'Alternate ' + i, cat: (i + 1) % 4 }));
  for (let i = 0; i < 7; i++) {
    for (const spicy of [false, true]) {
      r.g = null;
      r.spicy = spicy;
      const selected = spicy ? other : pack;
      const [current, previous] = spicy ? ['spicyUsed', 'whoUsed'] : ['whoUsed', 'spicyUsed'];
      const untouched = structuredClone(r[previous]);
      startWho(r, selected);
      for (let j = 0; j < 15; j++) {
        const history = r[current];
        assert.equal(history.length, (i * 15 + j) % 100 + 1);
        assert.equal(new Set(history).size, history.length);
        assert.equal(viewWho(r, 'h').prompt, selected[history.at(-1)].q);
        actWho(r, 'h', { type: 'skipWho' });
      }
      assert.deepEqual(r[previous], untouched);
    }
  }
});

test('Who migrates older nominations and defenses without changing votes, awards or clocks', () => {
  const { r, host, state, vote } = setup(true);
  const omitNewFields = () => {
    for (const key of ['eligible', 'candidates', 'byLot', 'defendant', 'results', 'verdict']) delete r.g[key];
  };
  vote('a', 'h');
  omitNewFields();
  migrateWho(r);
  assert.equal(state('a').mine, 'h');
  assert.deepEqual(state('a').candidates, state('a').participants);
  host('tally');
  host('pauseClock', 8_000);
  omitNewFields();
  r.g.ballots = [{ id: 'a', target: 'h' }];
  migrateWho(r);
  migrateWho(r);
  assert.deepEqual(state().leaders, ['h']);
  assert.equal(state().remainingMs, 12_000);
  assert.equal(state().paused, true);
  host('nextWho');
  tickWho(r, 12_000);
  host('endWho');
  assert.equal(state().awards[state().cat].total, 1);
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
