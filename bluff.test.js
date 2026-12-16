import test from 'node:test';
import assert from 'node:assert/strict';
import { startBluff, actBluff, viewBluff } from './bluff.js';

const prompts = Array.from({ length: 50 }, (_, i) => 'TEST_CUE_' + String(i).padStart(2, '0'));
const room = (ids = ['a', 'b', 'c']) => ({
  host: 'h', g: null, people: ['h', ...ids].map(id => ({
    id, online: true, score: 100, token: 'private-token'
  }))
});
function setup(count = 5, ids) {
  const r = room(ids);
  startBluff(r, count, prompts);
  const act = (id, type, fields) => actBluff(r, id, { type, ...fields });
  const deny = (...args) => {
    const before = structuredClone(r);
    assert.throws(() => act(...args));
    assert.deepEqual(r, before);
  };
  return {
    r, act, deny,
    host: type => act('h', type),
    line: (id, text) => act(id, 'line', { text }),
    guess: (id, key) => act(id, 'guess', { key }),
    state: (id = 'a') => viewBluff(r, id),
    member: id => r.people.find(p => p.id === id)
  };
}

test('Bluff start checks player count, available deck and party length before resetting scores', () => {
  const r = room(['a', 'b']);
  assert.equal(viewBluff(r, 'a'), null);
  r.people[2].online = false;
  assert.throws(() => startBluff(r, 10, prompts));
  r.people[2].online = true;
  for (const bad of [0, -1, 7, 51, 10.1, '10', NaN]) assert.throws(() => startBluff(r, bad, prompts));
  for (const bad of [null, prompts.slice(1), [...prompts.slice(1), prompts[1]], [...prompts.slice(1), ' ']]) {
    assert.throws(() => startBluff(r, 10, bad));
  }
  assert.equal(r.g, null);
  assert.ok(r.people.every(p => p.score === 100));
  startBluff(r, 10, prompts);
  assert.throws(() => startBluff(r, 10, prompts));
  assert.ok(r.people.every(p => !p.score));
});

test('Bluff writes and votes are private, immutable, and survive reconnection', () => {
  const { r, state, host, deny, line, member, guess } = setup();
  const original = state();
  assert.equal(original.phase, 'compose');
  assert.equal(original.number, 1);
  assert.deepEqual(original.options, []);
  assert.equal(original.mine, null);
  for (const s of prompts) if (s !== original.prompt) assert.ok(!JSON.stringify(original).includes(s));
  assert.ok(!JSON.stringify(original).includes('private-token'));
  for (const text of [null, [], 17, {}, '', '  \n\t', '\u200D\uFEFF', '\u202E', '\uD800', 'z'.repeat(181)]) {
    deny('a', 'line', { text });
  }
  deny('stranger', 'line', { text: 'X' });
  deny('a', 'ballot');
  deny('h', 'show');
  deny('h', 'endBluff');
  deny('a', 'guess', {key: 'x'});
  line('a', '  secret\n  A  ');
  assert.equal(state().mine, 'secret A');
  assert.ok(!JSON.stringify(state('h')).includes('secret A'));
  deny('a', 'line', { text: 'Changed' });
  member('b').online = false;
  deny('b', 'line', {text: 'Offline'});
  member('b').online = true;
  line('b', 'z'.repeat(180));
  deny('h', 'ballot');
  line('h', 'special truth');
  assert.ok(!JSON.stringify(state('c')).includes('special truth'));
  host('ballot');
  assert.equal(state().phase, 'vote');
  assert.equal(state().options.length, 3);
  assert.equal(state().totalEligible, 3);
  const key = text => state().options.find(o => o.text === text).key;
  const answer = key('special truth'), fake = key('secret A');
  assert.equal(new Set(state().options.map(o => o.key)).size, 3);
  assert.ok(state().options.every(o => o.key.length >= 16));
  for (const id of ['h', 'a', 'b', 'c']) {
    const v = state(id);
    assert.ok(v.options.every(o => o.real === null && o.voters === null && o.authors === null));
    assert.deepEqual(v.gains, {});
    assert.deepEqual(v.summary, []);
    assert.deepEqual(v.eligible, id === 'h' ? ['a', 'b', 'c'] : [id]);
  }
  assert.equal(state().options.find(o => o.own).key, fake);
  deny('c', 'line', { text: 'Too late' });
  deny('h', 'guess', { key: fake });
  deny('a', 'guess', { key: fake });
  deny('a', 'guess', { key: '__proto__' });
  deny('a', 'guess', { key: [answer] });
  guess('a', answer);
  deny('a', 'guess', { key: answer });
  guess('c', fake); // A guest who missed writing can still vote.
  assert.equal(state('h').myVote, null);
  assert.deepEqual(state('b').voted, ['a', 'c']);
  assert.ok(state('h').options.every(o => o.voters === null));
  const copy = state('c');
  Object.assign(r, JSON.parse(JSON.stringify(r)));
  assert.deepEqual(state('c'), copy);
  assert.equal(copy.myVote, fake);
  guess('b', fake);
  assert.ok(r.people.every(p => p.score === 0));
  deny('b', 'show');
  deny('a', 'skip');
  host('show');
  deny('h', 'show');
  deny('h', 'skip');
  assert.equal(state().phase, 'reveal');
  assert.deepEqual(state().gains, { a: 4, b: 0, c: 0 });
  assert.equal(member('a').score, 4);
  assert.equal(member('h').score, 0);
  assert.deepEqual(state().options.find(o => o.real).authors, ['h']);
  assert.deepEqual(state().options.find(o => o.key === fake).voters, ['c', 'b']);
  assert.deepEqual(state().summary[0], { id: 'a', hits: 1, fools: 2 });
  host('another');
  assert.equal(state().number, 2);
  assert.deepEqual(state().summary, []);
  assert.equal(state().mine, null);
  assert.equal(state().myVote, null);
  line('h', 'new truth');
  line('a', 'new fake');
  host('ballot');
  deny('b', 'guess', { key: fake });
});

test('Bluff merges duplicates without exposing authors and credits both matches and shared fakes', () => {
  const { state, host, line, deny, guess } = setup(5, ['a', 'b', 'c', 'd', 'e']);
  line('a', '  ЕЖ  ');
  line('b', 'Текст   номер 2!');
  line('c', 'текст номер 2');
  line('d', 'Другое');
  line('h', 'Ёж!');
  host('ballot');
  assert.equal(state().totalEligible, 4);
  assert.deepEqual(state().eligible, []);
  assert.deepEqual(state('b').eligible, ['b']);
  assert.equal(state().options.length, 3);
  const real = state().options.find(o => o.text === 'Ёж!');
  const fake = state('b').options.find(o => o.own);
  assert.ok(real.own);
  assert.ok(state('c').options.find(o => o.key === fake.key).own);
  deny('a', 'guess', { key: fake.key });
  deny('c', 'guess', { key: fake.key });
  guess('d', fake.key);
  guess('e', fake.key);
  guess('c', real.key);
  host('show');
  assert.deepEqual(state().gains, { a: 2, b: 2, c: 4, d: 0, e: 0 });
  assert.deepEqual(state().summary[0], { id: 'a', hits: 1, fools: 0 });
  assert.deepEqual(state().summary[2], { id: 'c', hits: 1, fools: 2 });
  deny('a', 'endBluff');
  host('endBluff');
  assert.equal(state().phase, 'finished');
  assert.equal(state().summary[2].fools, 2);
  deny('h', 'another');
});

test('Bluff handles dropouts, unanimous matches, early voting and skip without awarding stale points', () => {
  const { r, state, host, line, deny, guess, member } = setup(5, ['a', 'b']);
  line('h', 'x'); deny('h', 'ballot');
  line('a', 'y'); member('b').online = false;
  deny('h', 'ballot');
  member('b').online = true;
  host('ballot');
  guess('a', state().options.find(o => !o.own).key);
  host('skip');
  assert.equal(state().number, 2);
  assert.ok(r.people.every(p => p.score === 0));
  for (const p of r.people) line(p.id, 'Все совпали');
  host('ballot');
  assert.equal(state().totalEligible, 0);
  assert.equal(state().options.length, 1);
  host('show');
  assert.deepEqual(state().gains, { a: 2, b: 2 });
  host('another');
  host('skip');
  host('skip');
  line('a', 'Private');
  line('h', 'Other');
  host('ballot');
  host('skip');
  assert.equal(state().phase, 'finished');
  assert.deepEqual(state().options, []);
  assert.equal(state().mine, null);
  assert.equal(state().summary[0].hits, 1);
  assert.equal(member('a').score, 2);
  deny('h', 'show');
});

test('Bluff cycles a deck across replays without repeating within a game, up to 50 rounds', () => {
  const r = room();
  let cycle = new Set();
  for (const count of [5, 10, 15, 25, 50, 50]) {
    const game = new Set();
    startBluff(r, count, prompts);
    for (let i = 1; i <= count; i++) {
      const current = viewBluff(r, 'a');
      if (cycle.size === 50) cycle = new Set();
      assert.equal(current.number, i);
      assert.equal(current.count, count);
      assert.ok(!game.has(current.prompt) && !cycle.has(current.prompt));
      cycle.add(current.prompt);
      game.add(current.prompt);
      for (const p of r.people) actBluff(r, p.id, { type: 'line', text: p.id });
      actBluff(r, 'h', { type: 'ballot' });
      const truth = viewBluff(r, 'h').options.find(o => o.own);
      actBluff(r, 'a', { type: 'guess', key: truth.key });
      actBluff(r, 'h', { type: 'show' });
      actBluff(r, 'h', { type: 'another' });
    }
    const result = viewBluff(r, 'a');
    assert.equal(result.phase, 'finished');
    assert.equal(result.summary[0].hits, count);
    assert.equal(r.people[1].score, count * 2);
    assert.ok(result.options.some(o => o.real));
    assert.equal(r.bluffUsed.length, cycle.size);
    r.g = null;
  }
});
