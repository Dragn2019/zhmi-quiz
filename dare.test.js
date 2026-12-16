import test from 'node:test';
import assert from 'node:assert/strict';
import { startDare, viewDare, actDare, tickDare, presenceDare } from './dare.js';

const pack = Array.from({ length: 60 }, (_, i) => 'Synthetic card ' + i);
const room = () => ({
  host: 'h', g: null, people: ['h', 'a', 'b', 'c'].map(id => ({
    id, score: 70, online: true, token: 'private'
  }))
});

function setup(rounds) {
  const r = room();
  r.dareRounds = rounds;
  startDare(r, pack, 0);
  const act = (id, type, now = 0, fields = {}) => actDare(r, id, { type, ...fields }, now);
  const deny = (...args) => {
    const before = structuredClone(r);
    assert.throws(() => act(...args));
    assert.deepEqual(r, before);
  };
  const raise = (id, amount, now) => act(id, 'raiseDare', now, { amount });
  const host = (type, now) => act('h', type, now);
  return {
    r, act, deny, raise, host,
    view: (now = 0) => viewDare(r, 'h', now),
    tick: now => tickDare(r, now),
    score: id => r.people.find(p => p.id === id).score,
    reload: () => Object.assign(r, JSON.parse(JSON.stringify(r))),
    count: (id, delta, now) => act(id, 'countDare', now, { delta }),
    connect(id, online, now) {
      r.people.find(p => p.id === id).online = online;
      return presenceDare(r, now);
    },
    speak(id = 'a', amount = 3) {
      raise(id, amount);
      if (amount < 20) act('h', 'closeDare', 0, { amount });
      act(id, 'startDareClock');
      assert.equal(tickDare(r, 3_000), true);
    }
  };
}

test('Dare validates players, pack and count, and never sends the future deck', () => {
  const r = room();
  assert.equal(viewDare(r, 'h'), null);
  assert.equal(tickDare(r), false);
  assert.equal(presenceDare(r), false);
  for (const invalid of [null, pack.slice(1), [null, ...pack.slice(1)],
    ['  ', ...pack.slice(1)], [pack[1] + ' ', ...pack.slice(1)]]) {
    assert.throws(() => startDare(r, invalid));
  }
  r.people[0].online = false;
  assert.throws(() => startDare(r, pack));
  r.people[0].online = true;
  r.people[2].online = r.people[3].online = false;
  assert.throws(() => startDare(r, pack));
  r.people[2].online = true;
  for (const n of [0, 3, 5.2, 20, '10']) {
    r.dareRounds = n;
    assert.throws(() => startDare(r, pack));
  }
  assert.equal(r.g, null);
  assert.ok(r.people.every(p => p.score === 70));
  delete r.dareRounds;
  startDare(r, pack, 200);
  assert.throws(() => startDare(r, pack));
  assert.ok(r.people.every(p => p.score === 0));
  const g = viewDare(r, 'a', 200);
  assert.equal(g.count, 10);
  assert.equal(g.number, 1);
  assert.equal(g.remainingMs, 20_000);
  assert.deepEqual(g.participants, ['h', 'a', 'b']);
  assert.ok(pack.includes(g.prompt));
  for (const key of ['deck', 'dareUsed', 'dareSpicyUsed', 'deadline', 'token']) assert.ok(!(key in g));
  assert.equal(JSON.stringify(g).split('Synthetic card').length, 2);
  g.participants.length = 0;
  assert.equal(r.g.participants.length, 3);
  r.people[3].online = true;
  assert.throws(() => actDare(r, 'c', { type: 'raiseDare', amount: 3 }, 200));
});

test('Dare rejects stale, non-integer and self raises, locks passes and resets the timer on accepted raises', () => {
  const { deny, raise, host, act, view, tick } = setup();
  deny('h', 'closeDare');
  deny('stranger', 'raiseDare', 0, { amount: 3 });
  for (const amount of [null, '4', [5], 1, 21, 2.4, Infinity, NaN]) deny('b', 'raiseDare', 1, { amount });
  raise('a', 2, 500);
  assert.equal(view(500).clockMs, 8_000);
  deny('a', 'passDare', 600);
  deny('a', 'raiseDare', 600, { amount: 4 });
  deny('b', 'raiseDare', 600, { amount: 2 });
  deny('b', 'closeDare', 600);
  act('b', 'passDare', 1_000);
  deny('b', 'passDare', 1_000);
  deny('b', 'raiseDare', 1_100, { amount: 3 });
  assert.equal(view(1_100).remainingMs, 7_400);
  assert.equal(tick(8_499), false);
  raise('h', 4, 8_499);
  assert.equal(view(8_499).remainingMs, 8_000);
  raise('a', 6, 8_499);
  assert.deepEqual(view().bids, [
    { id: 'a', amount: 2 }, { id: 'h', amount: 4 }, { id: 'a', amount: 6 }
  ]);
  host('passDare', 9_000);
  act('c', 'passDare', 9_000);
  assert.equal(view().phase, 'ready');
  assert.equal(view().judge, 'h');
  assert.equal(view().leader, 'a');
  assert.equal(view().bid, 6);
  assert.deepEqual(view().passed, ['b', 'h', 'c']);
  deny('c', 'raiseDare', 9_000, { amount: 20 });
  deny('b', 'startDareClock', 9_100);
});

test('Dare empty, skipped and maximum auctions and early finish never create spurious points', () => {
  const { r, host, act, deny, tick, view, raise } = setup(5);
  assert.equal(tick(19_999), false);
  deny('a', 'raiseDare', 20_000, { amount: 5 });
  assert.equal(tick(20_000), true);
  assert.deepEqual(view().result, { reason: 'empty', delta: 0 });
  deny('h', 'undoDare');
  deny('a', 'nextDare');
  host('nextDare', 22_000);
  assert.equal(view().number, 2);
  for (const id of view().participants) act(id, 'passDare', 23_000);
  assert.deepEqual(view().result, { reason: 'empty', delta: 0 });
  host('nextDare', 24_000);
  raise('b', 20, 25_000);
  assert.equal(view().phase, 'ready');
  assert.deepEqual(view().passed, []);
  deny('a', 'skipDare');
  host('skipDare');
  assert.deepEqual(view().result, { reason: 'skipped', delta: 0 });
  deny('h', 'undoDare');
  deny('a', 'endDare');
  host('endDare');
  assert.equal(view().phase, 'finished');
  assert.equal(view().number, 3);
  assert.ok(r.people.every(p => p.score === 0));
  deny('h', 'nextDare');
  deny('h', 'skipDare');
  assert.equal(tick(100_000), false);
});

test('Dare gives a full countdown and speech after lag, accepts rapid counts, and reverses scoring once', () => {
  const { deny, raise, host, act, view, tick, count, score, reload } = setup();
  raise('b', 4, 1_000);
  deny('a', 'raiseDare', 9_000, { amount: 5 });
  assert.equal(tick(9_000), true);
  assert.equal(view().phase, 'ready');
  assert.equal(view().remainingMs, 0);
  host('startDareClock', 10_000);
  assert.equal(view().phase, 'countdown');
  assert.equal(view().clockMs, 3_000);
  deny('h', 'countDare', 11_000, { delta: 1 });
  deny('h', 'pauseDare', 11_000);
  assert.equal(tick(12_999), false);
  reload();
  assert.equal(tick(55_000), true);
  assert.equal(view(55_000).phase, 'speaking');
  assert.equal(view(55_000).remainingMs, 20_000);
  deny('b', 'countDare', 55_001, { delta: 1 });
  deny('b', 'stopDare', 55_002);
  deny('h', 'settleDare', 55_003);
  for (const delta of [0, -1, 2, 0.1, '1', null]) deny('h', 'countDare', 56_000, { delta });
  for (let i = 0; i < 20; i++) count('h', 1, 56_100);
  deny('h', 'countDare', 56_101, { delta: 1 });
  assert.equal(view().answers, 20);
  assert.equal(tick(74_999), false);
  assert.equal(tick(75_000), true);
  assert.equal(view().phase, 'review');
  deny('b', 'settleDare');
  for (let i = 0; i < 17; i++) count('h', -1);
  host('settleDare');
  assert.equal(score('b'), -4);
  assert.deepEqual(view().result, { reason: 'scored', delta: -4 });
  reload();
  deny('h', 'settleDare');
  deny('h', 'skipDare');
  deny('b', 'undoDare');
  host('undoDare');
  assert.equal(score('b'), 0);
  assert.equal(view().phase, 'review');
  assert.equal(view().answers, 3);
  assert.equal(view().result, null);
  deny('h', 'undoDare');
  count('h', 1);
  act('h', 'settleDare');
  assert.equal(score('b'), 4);
  assert.deepEqual(view().result, { reason: 'scored', delta: 4 });
  host('nextDare');
  deny('h', 'undoDare');
  assert.equal(score('b'), 4);
  assert.equal(view().answers, 0);
  assert.equal(view().leader, null);
  assert.equal(view().judge, null);
  assert.deepEqual(view().bids, []);
});

test('Dare separates host and judge when host wins, and freezes exact remaining time for both clocks', () => {
  const { host, act, raise, view, tick, deny, count, score, reload } = setup();
  raise('h', 2, 1_000);
  deny('a', 'pauseDare', 1_500);
  host('pauseDare', 1_500);
  deny('h', 'pauseDare');
  deny('a', 'passDare');
  deny('b', 'raiseDare', 2_000, { amount: 3 });
  reload();
  assert.equal(tick(90_000), false);
  assert.equal(view(90_000).remainingMs, 7_500);
  host('resumeDare', 90_000);
  assert.equal(tick(97_499), false);
  assert.equal(tick(97_500), true);
  assert.equal(view().judge, 'a');
  host('startDareClock', 98_000);
  assert.equal(tick(101_000), true);
  count('a', 1, 101_100);
  deny('h', 'countDare', 101_200, { delta: 1 });
  deny('b', 'pauseDare', 101_300);
  act('a', 'pauseDare', 101_400);
  assert.equal(view().paused, true);
  deny('a', 'countDare', 102_000, { delta: 1 });
  assert.equal(tick(160_000), false);
  reload();
  host('resumeDare', 200_000);
  assert.equal(view(200_000).remainingMs, 19_600);
  count('a', 1, 201_000);
  host('pauseDare', 202_000);
  act('a', 'resumeDare', 205_000);
  assert.equal(view(205_000).remainingMs, 17_600);
  deny('h', 'stopDare', 206_000);
  act('a', 'stopDare', 206_000);
  assert.equal(view().phase, 'review');
  deny('h', 'settleDare');
  act('a', 'settleDare');
  assert.equal(score('h'), 2);
  assert.equal(score('a'), 0);
});

test('Dare keeps an offline leader, cancels interrupted countdowns and replaces a disconnected judge', () => {
  const { connect, tick, act, view, raise, host, deny, reload } = setup();
  raise('b', 4, 500);
  assert.equal(connect('b', false, 1_500), false);
  assert.equal(tick(8_500), true);
  assert.equal(view().leader, 'b');
  assert.equal(view().judge, 'h');
  deny('h', 'startDareClock');
  deny('b', 'startDareClock');
  connect('b', true, 9_000);
  act('b', 'startDareClock', 9_100);
  assert.equal(connect('h', false, 9_200), true);
  assert.equal(view().phase, 'ready');
  assert.equal(view().judge, 'a');
  assert.equal(connect('h', true, 9_300), false);
  deny('h', 'startDareClock');
  act('a', 'startDareClock', 9_400);
  assert.equal(connect('b', false, 10_000), true);
  assert.equal(tick(13_000), false);
  assert.equal(view().phase, 'ready');
  reload();
  connect('b', true, 14_000);
  act('b', 'startDareClock', 15_000);
  assert.equal(tick(18_000), true);
  assert.equal(connect('a', false, 20_050), true);
  assert.equal(view().judge, 'h');
  assert.equal(view().paused, true);
  assert.equal(tick(200_000), false);
  assert.equal(view(200_000).remainingMs, 17_950);
  host('resumeDare', 200_000);
  assert.equal(connect('b', false, 200_500), true);
  deny('h', 'resumeDare');
  assert.equal(connect('b', true, 202_000), false);
  host('resumeDare', 202_000);
  assert.equal(tick(219_449), false);
  assert.equal(tick(219_450), true);
  assert.equal(view().phase, 'review');
  assert.equal(connect('h', false, 220_000), true);
  assert.equal(view().judge, 'c');
  act('c', 'settleDare');
  assert.deepEqual(view().result, { reason: 'scored', delta: -4 });
});

test('Dare restores a judge who refreshes during a manual pause until the substitute resumes', () => {
  const { speak, host, connect, view, count, reload, deny, act } = setup();
  speak('b');
  count('h', 1, 4_000);
  host('pauseDare', 5_000);
  connect('h', false, 6_000);
  assert.equal(view().judge, 'a');
  reload();
  assert.equal(connect('h', true, 8_000), true);
  assert.equal(view().judge, 'h');
  assert.equal(view().remainingMs, 18_000);
  assert.equal(view().answers, 1);
  deny('a', 'resumeDare', 9_000);
  connect('h', false, 10_000);
  act('a', 'resumeDare', 11_000);
  assert.equal(connect('h', true, 12_000), false);
  assert.equal(view().judge, 'a');
  count('a', 1, 12_000);
  assert.equal(view().answers, 2);
});

test('Dare never appoints the bidder as judge when everyone else leaves', () => {
  const { speak, host, connect, view, deny, act } = setup();
  speak('h');
  connect('c', false, 5_000);
  connect('b', false, 5_000);
  assert.equal(connect('a', false, 5_000), true);
  assert.equal(view().judge, null);
  assert.equal(view().paused, true);
  deny('h', 'resumeDare');
  assert.equal(connect('b', true, 50_000), true);
  assert.equal(view().judge, 'b');
  act('b', 'stopDare');
  act('b', 'settleDare');
  connect('b', false, 60_000);
  host('undoDare');
  assert.equal(view().judge, null);
  connect('a', true, 61_000);
  assert.equal(view().judge, 'a');
  host('skipDare');
  assert.deepEqual(view().result, { reason: 'skipped', delta: 0 });
});

test('Dare permits a host to void any active attempt without a score and finishes on the chosen round', () => {
  const { r, act, raise, host, tick, view, count, deny } = setup(5);
  for (const [i, name] of ['bidding', 'ready', 'countdown', 'speaking', 'review'].entries()) {
    if (i > 0) raise('a', 20);
    if (i > 1) act('a', 'startDareClock');
    if (i > 2) {
      tick(3_000);
      count('h', 1, 3_100);
    }
    if (i > 3) host('stopDare', 3_200);
    assert.equal(view().phase, name);
    assert.equal(view().number, i + 1);
    deny('c', 'skipDare');
    host('skipDare');
    assert.deepEqual(view().result, { reason: 'skipped', delta: 0 });
    assert.equal(tick(90_000), false);
    host('nextDare');
  }
  assert.equal(view().phase, 'finished');
  assert.equal(view().number, 5);
  assert.ok(r.people.every(p => !p.score));
});

test('Dare rotates 60-card packs independently across completed and interrupted games', () => {
  const r = room();
  const alternate = pack.map((_, i) => 'Alternate ' + i);
  const seen = [new Set(), new Set()], latest = [null, null];
  for (const length of [1, 3, 5, 6, 15, 15, 15, 10, 4, 15, 15, 15, 15]) {
    for (const index of [0, 1]) {
      r.g = null;
      r.dareSpicy = !!index;
      r.dareRounds = length <= 5 ? 5 : length <= 10 ? 10 : 15;
      startDare(r, index ? alternate : pack, 0);
      const party = new Set();
      for (let i = 0; i < length; i++) {
        const { number, prompt } = viewDare(r, 'a');
        assert.equal(number, i + 1);
        assert.ok((index ? alternate : pack).includes(prompt));
        if (seen[index].size === 60) seen[index].clear();
        assert.ok(!seen[index].has(prompt) && !party.has(prompt));
        assert.notEqual(latest[index], prompt);
        latest[index] = prompt;
        seen[index].add(prompt);
        party.add(prompt);
        actDare(r, 'h', { type: 'skipDare' }, 100);
        if (i + 1 < length) actDare(r, 'h', { type: 'nextDare' }, 200);
      }
      actDare(r, 'h', { type: 'endDare' }, 300);
    }
  }
});
