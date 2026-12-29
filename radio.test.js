import test from 'node:test';
import assert from 'node:assert/strict';
import { startRadio, actRadio, viewRadio, evaluateRadio } from './radio.js';

const cards = line => line.split(' ');
const hand = line => evaluateRadio(cards(line));
const strength = line => hand(line).score;
const person = (_, i) => ({ id: 'p' + i, online: true, token: 'secret-' + i, score: 0 });
const room = n => ({ g: null, host: 'p0', people: Array.from({ length: n }, person) });
function game(n = 4) {
  const r = room(n);
  startRadio(r);
  return r;
}
const view = (r, id = r.host) => viewRadio(r, id);
const act = (r, id, type, data) => actRadio(r, id, { type, ...data });
const signal = (r, id, value) => act(r, id, 'signalRadio', { value });
const shift = (r, id, value) => act(r, id, 'shiftRadio', { value });
const ready = (r, id, value = true) => act(r, id, 'readyRadio', { ready: value });
const swap = (r, id, target) => act(r, id, 'swapRadio', { id: target });
const advance = r => act(r, r.host, 'nextRadio');
const reload = r => Object.assign(r, JSON.parse(JSON.stringify(r)));
function denied(r, id, type, data) {
  const before = structuredClone(r);
  assert.throws(() => act(r, id, type, data));
  assert.deepEqual(r, before);
}
function tune(r) {
  for (const id of r.g.players) signal(r, id, 1);
  for (const id of r.g.players) shift(r, id, 0);
  assert.equal(view(r).phase, 'tuneRadio');
}

// Fixed legal hands increase in strength from p0 (jack high) to p5 (pair of fours).
function dealInOrder(r) {
  r.g.community = cards('2s 4h 7c');
  r.g.upcoming = cards('9d Js');
  const hands = ['3s 5h', 'Qc 6d', 'Kc 8s', 'Ac Th', '2d 3d', '4d Qh'];
  r.g.players.forEach((id, i) => r.g.hands[id] = cards(hands[i]));
  tune(r);
}

function arrange(r, indices) {
  const wanted = indices.map(i => 'p' + i);
  wanted.forEach((id, i) => {
    const current = view(r).order[i];
    if (current !== id) swap(r, current, id);
  });
  assert.deepEqual(view(r).order, wanted);
}

function finishDeal(r) {
  for (const id of r.g.players) ready(r, id);
  return view(r).result;
}

test('All hand categories are ordered, with an ace low only on the wheel', () => {
  const examples = [
    ['2s 4h 7c 9d Js', 'Старшая карта'],
    ['2d 2s Ac 4s Qh', 'Пара'],
    ['3c 3d 2s 2d 4s', 'Две пары'],
    ['2c 2d 2h As Qs', 'Тройка'],
    ['As 2h 3d 4s 5d', 'Стрит'],
    ['2s 4s 6s 8s Js', 'Флеш'],
    ['3s 3d 3h As Ad', 'Фулл-хаус'],
    ['2s 2d 2h 2c 3s', 'Каре'],
    ['As 2s 3s 4s 5s', 'Стрит-флеш'],
    ['Ts Js Qs Ks As', 'Роял-флеш']
  ];
  let previous = -1;
  for (const [line, title] of examples) {
    const result = hand(line);
    assert.ok(result.label.startsWith(title));
    assert.deepEqual(new Set(result.best), new Set(cards(line)));
    assert.ok(result.score > previous);
    previous = result.score;
  }
  assert.deepEqual(hand('2h 5s As 3c 4d').best, cards('5s 4d 3c 2h As'));
  assert.ok(strength('2h 5s As 3c 4d') < strength('2d 4s 3d 5h 6d'));
  assert.ok(strength('Qs Ks Ac 2d 3h') < strength('2s 2d 3h 4c 5h'));
  for (const invalid of [null, ['As'], cards('Ac Ac 8s 7d 2h'), cards('Ax 7s 8s 9s Ts'),
    cards('Ac 2s 3h 4d 5d 6c 7h 8s')]) assert.throws(() => evaluateRadio(invalid));
});

test('All kickers count. Suits and cards outside the best five never break a tie', () => {
  for (const [weaker, stronger] of [
    ['Ah Kd 9c 8s 3h', 'As Kc 9s 8h 4d'],
    ['Ah Ad 9c 8s 3h', 'As Ac 9s 8h 4d'],
    ['As Ac 9c 9s 3h', 'As Ac 9s 9h 4d'],
    ['As Ac 8c 8s Kh', 'As Ac 9s 9h 2d'],
    ['As Ac Ah 9s 3h', 'As Ac Ah 9h 4d'],
    ['Ah Kh 9h 8h 3h', 'As Ks 9s 8s 4s'],
    ['As Ac Ah 8s 8h', 'As Ac Ah 9h 9d'],
    ['As Ac Ah Ad 3h', 'As Ac Ah Ad 4d']
  ]) assert.ok(strength(weaker) < strength(stronger), weaker);
  assert.equal(strength('Ah Ad 9c 8s 3h'), strength('Ac As 9h 8c 3s'));
  assert.equal(strength('Ah Kd Qh Js Tc 7s 5c'), strength('Ah Kd Qh Js Tc 7d 2h'));
});

test('Five-card selection handles two trips, three pairs, suited runs and playing the board', () => {
  for (const [line, best] of [
    ['As Ac Ah Kh Ks Kc 2d', 'As Ac Ah Kh Ks'],
    ['As Ah Qh Qc Js Jc Kd', 'As Ah Qh Qc Kd'],
    ['As Ah Ad Ac Kh Kd Js', 'As Ah Ad Ac Kh'],
    ['As 2h 3c 4d 5s 6d 7s', '7s 6d 5s 4d 3c'],
    ['As 2s 3s 4s 5s 6s 7s', '7s 6s 5s 4s 3s'],
    ['2s 3s 4s 5d 6h 8s Ks', 'Ks 8s 4s 3s 2s'],
    ['Ts Js Qs Ks As 2d 2c', 'As Ks Qs Js Ts'],
    ['5s 5d 8h Ac 4d 5c', '5s 5d 5c Ac 8h']
  ]) {
    const result = hand(line);
    assert.deepEqual(result.best, cards(best));
    assert.equal(result.score, strength(best));
  }
});

test('Only a connected group of two to six, including the host, may start', () => {
  for (const n of [0, 1, 7]) assert.throws(() => startRadio(room(n)));
  const r = room(3);
  assert.equal(view(r), null);
  r.people[2].online = false;
  assert.throws(() => startRadio(r));
  r.people[2].online = true;
  r.people[2].spectator = true;
  assert.throws(() => startRadio(r));
  r.people[2].spectator = false;
  r.host = 'unknown';
  assert.throws(() => startRadio(r));
  assert.equal(r.g, null);
  r.host = 'p2';
  startRadio(r);
  assert.throws(() => startRadio(r));
  assert.equal(view(r, 'unknown'), null);
  denied(r, 'unknown', 'signalRadio', { value: 1 });
});

test('No hidden cards, future board, strength codes or other signals reach a client', () => {
  for (let n = 2; n <= 6; n++) {
    const r = game(n);
    const ids = r.g.players;
    const allCards = [...r.g.community, ...r.g.upcoming, ...Object.values(r.g.hands).flat()];
    assert.equal(allCards.length, n * 2 + 5);
    assert.equal(new Set(allCards).size, allCards.length);
    const keys = 'mode phase players number wins losses shield community hand label best signals shifts ready order result'.split(' ').sort();
    for (const [i, phase] of ['signalRadio', 'shiftRadio', 'tuneRadio'].entries()) {
      if (i === 0) signal(r, r.host, 0);
      if (i === 1) shift(r, r.host, 0);
      for (const id of ids) {
        const g = view(r, id);
        assert.equal(g.phase, phase);
        assert.deepEqual(Object.keys(g).sort(), keys);
        assert.equal(g.result, null);
        assert.equal(g.community.length, i + 3);
        assert.equal(g.hand.length, 2);
        assert.deepEqual(g.hand, r.g.hands[id]);
        assert.equal(g.best.length, 5);
        assert.equal(g.label, evaluateRadio([...g.community, ...g.hand]).label);
        assert.ok(g.best.every(c => g.hand.includes(c) || g.community.includes(c)));
        const serialized = JSON.stringify(g);
        for (const c of allCards) {
          const included = g.hand.includes(c) || g.community.includes(c);
          assert.equal(serialized.includes(JSON.stringify(c)), included);
        }
        assert.ok(!serialized.includes('secret-'));
        const selected = id === r.host ? { p0: 0 } : {};
        assert.deepEqual(g.signals, i === 0 ? selected : r.g.signals);
        assert.deepEqual(g.shifts, i === 1 ? selected : r.g.shifts);
        assert.deepEqual(g.ready, i < 2 ? ['p0'] : []);
        if (i < 2) assert.deepEqual(g.order, []);
      }
      if (i === 0) {
        signal(r, r.host, 2);
        for (const id of ids.slice(1)) signal(r, id, 1);
        assert.equal(view(r).signals.p0, 2);
      } else if (i === 1) {
        shift(r, r.host, -1);
        for (const id of ids.slice(1)) shift(r, id, 0);
        assert.equal(view(r).shifts.p0, -1);
        assert.deepEqual(new Set(view(r).order), new Set(ids));
      }
      reload(r);
    }
    const result = finishDeal(r);
    for (const id of ids) {
      assert.deepEqual(result.hands[id].hand, r.g.hands[id]);
      assert.deepEqual(result.hands[id].best, view(r, id).best);
      assert.deepEqual(Object.keys(result.hands[id]).sort(), ['best', 'hand', 'label']);
    }
    view(r).result.hands.p0.hand.pop();
    assert.equal(view(r).result.hands.p0.hand.length, 2);
    assert.ok(r.people.every(p => p.score === 0));
  }
});

test('Signals, shifts, swaps and confirmations are strict and scoped to their stage', () => {
  const r = game(5);
  for (const value of [-1, 0.1, 3, '1', null, false, {}, [1]]) denied(r, 'p0', 'signalRadio', { value });
  denied(r, 'p0', 'shiftRadio', { value: 0 });
  denied(r, 'p0', 'readyRadio', { ready: true });
  denied(r, 'p0', 'swapRadio', { id: 'p1' });
  denied(r, 'p0', 'nextRadio');
  denied(r, 'p0', 'other');
  [2, 0, 1, 2, 0].forEach((value, i) => signal(r, 'p' + i, value));
  denied(r, 'p1', 'signalRadio', { value: 0 });
  for (const value of [-2, 0.1, 2, '0', false, null]) denied(r, 'p0', 'shiftRadio', { value });
  [1, -1, 0, 0, 0].forEach((value, i) => shift(r, 'p' + i, value));
  assert.deepEqual(view(r).order, ['p1', 'p4', 'p2', 'p3', 'p0']);
  denied(r, 'p0', 'swapRadio', { id: 'p0' });
  denied(r, 'p0', 'swapRadio', { id: 'unknown' });
  denied(r, 'p1', 'shiftRadio', { value: 0 });
  denied(r, 'p0', 'readyRadio', { ready: 1 });
  ready(r, 'p1');
  ready(r, 'p1');
  assert.deepEqual(view(r).ready, ['p1']);
  ready(r, 'p1', false);
  assert.deepEqual(view(r).ready, []);
  for (const id of r.g.players.slice(1)) ready(r, id);
  swap(r, 'p1', 'p3');
  assert.deepEqual(view(r).order, ['p3', 'p4', 'p2', 'p1', 'p0']);
  assert.deepEqual(view(r).ready, []);
  finishDeal(r);
  denied(r, 'p0', 'readyRadio', { ready: true });
  denied(r, 'p0', 'swapRadio', { id: 'p1' });
  denied(r, 'p1', 'nextRadio');
  reload(r);
  advance(r);
  assert.equal(view(r).number, 2);
  assert.deepEqual(view(r).ready, []);
  assert.deepEqual(view(r).signals, {});
  assert.deepEqual(view(r).shifts, {});
  assert.deepEqual(view(r).order, []);
  assert.equal(view(r).result, null);
});

test('Disconnects preserve completed moves and wait for missing players, including after reload', () => {
  const r = game(3);
  signal(r, 'p1', 0);
  r.people[1].online = false;
  denied(r, 'p1', 'signalRadio', { value: 1 });
  signal(r, 'p0', 2);
  signal(r, 'p2', 2);
  assert.equal(view(r).phase, 'shiftRadio');
  assert.equal(view(r).signals.p1, 0);
  shift(r, 'p0', 0);
  shift(r, 'p2', 1);
  reload(r);
  assert.equal(view(r).phase, 'shiftRadio');
  assert.deepEqual(view(r).ready, ['p0', 'p2']);
  r.people[1].online = true;
  shift(r, 'p1', -1);
  ready(r, 'p1');
  r.people[1].online = false;
  ready(r, 'p0');
  ready(r, 'p2');
  assert.equal(view(r).phase, 'resultRadio');
});

test('An exact tie accepts either order, even when both pocket cards are irrelevant', () => {
  const r = game(4);
  r.g.community = cards('Ts Js Qs');
  r.g.upcoming = cards('Ks As');
  r.g.players.forEach((id, i) => r.g.hands[id] = cards(['2c 4h', '7d 7h', 'Ac Td', '9c 3s'][i]));
  tune(r);
  arrange(r, [3, 1, 0, 2]);
  const result = finishDeal(r);
  assert.equal(result.success, true);
  assert.equal(result.saved, false);
  assert.ok(view(r).shield);
  assert.deepEqual(result.correct, view(r).order);
  assert.deepEqual(result.wrong, []);
  assert.ok(Object.values(result.hands).every(h => h.label === 'Роял-флеш'));
});

test('A single inversion is rescued once, and the last result survives a 3–2 team win', () => {
  const r = game(4);
  const plans = [
    [[0, 1, 2, 3], 1, 0, true, []],
    [[0, 2, 1, 3], 2, 0, false, ['p2', 'p1']],
    [[0, 2, 1, 3], 2, 1, false, ['p2', 'p1']],
    [[1, 2, 0, 3], 2, 2, false, ['p1', 'p2', 'p0']],
    [[0, 1, 2, 3], 3, 2, false, []]
  ];
  plans.forEach(([order, wins, losses, shield, wrong], i) => {
    if (i) advance(r);
    dealInOrder(r);
    arrange(r, order);
    const result = finishDeal(r);
    const g = view(r);
    assert.equal(g.number, i + 1);
    assert.equal(g.wins, wins);
    assert.equal(g.losses, losses);
    assert.equal(g.shield, shield);
    assert.equal(result.saved, i === 1);
    assert.equal(result.success, i !== 2 && i !== 3);
    assert.deepEqual(result.correct, g.players);
    assert.deepEqual(result.wrong, wrong);
    assert.equal(g.phase, i === 4 ? 'finished' : 'resultRadio');
    reload(r);
    assert.deepEqual(view(r, 'p2').result, result);
  });
  denied(r, 'p0', 'nextRadio');
  denied(r, 'p0', 'readyRadio', { ready: true });
});

test('One adjacent drop can be two inversions. Three failures end the game with shield unused', () => {
  const r = game(6);
  for (let i = 0; i < 3; i++) {
    if (i) advance(r);
    dealInOrder(r);
    arrange(r, [1, 2, 0, 3, 4, 5]);
    const result = finishDeal(r);
    assert.equal(result.saved, false);
    assert.equal(result.success, false);
    assert.deepEqual(result.wrong, ['p1', 'p2', 'p0']);
    assert.equal(view(r).losses, i + 1);
    assert.equal(view(r).wins, 0);
    assert.ok(view(r).shield);
  }
  assert.equal(view(r).phase, 'finished');
  denied(r, 'p0', 'nextRadio');
});
