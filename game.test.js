import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sample } from './sample.js';
import { act, start, view } from './game.js';

const { rounds, final } = sample;
const itemsOf = r => rounds[r].flatMap((topic, row) =>
  topic.items.map((item, col) => ({ row, col, ...item })));
const first = kind => itemsOf(0).find(item => item.kind === kind);

function setup(...ids) {
  const people = ['host', ...ids].map(id => ({
    id, name: id, score: 0, online: true, token: 'DO_NOT_SHARE'
  }));
  const room = { host: 'host', people, g: null };
  const play = (id, type, data = {}) => act(room, id, { type, ...data });
  function deny(...args) {
    const before = structuredClone(room);
    assert.throws(() => play(...args));
    assert.deepEqual(room, before);
  }
  return {
    room, play, deny, host: (type, data) => play('host', type, data),
    state: (id = 'a') => view(room, id),
    member: id => people.find(p => p.id === id)
  };
}

test('Full game with seven players, through all 40 cells, final stakes and scores', () => {
  const { room, play, host, state, member } = setup('a','b','c','d','e','f','g');
  assert.equal(state(), null);
  start(room, 'b');
  assert.equal(state().chooser, 'b');
  for (const r of [0, 1]) {
    const items = itemsOf(r);
    assert.equal(items.length, 20);
    assert.equal(items.filter(i => i.kind === 'cat').length, 2);
    assert.equal(items.filter(i => i.kind === 'auction').length, 1);
    const chooser = state().chooser;
    if (r === 1) assert.equal(member(chooser).score, 0);
    for (const [i, { row, col, q, a, kind }] of items.entries()) {
      const { phase, round, remaining, board, chooser } = state();
      const price = (r + 1) * (col + 1) * 100;
      assert.equal(phase, 'board');
      assert.equal(round, r);
      assert.equal(remaining, 20 - i);
      assert.deepEqual(board[row].cells[col], { price, used: false });
      play(chooser, 'pick', { row, col });
      assert.equal(state().current.kind, kind);
      assert.equal(state().board[row].cells[col].used, true);
      assert.equal(state().current.by, chooser);
      if (kind === 'cat') {
        play(chooser, 'give', { id: chooser === 'a' ? 'b' : 'a' });
        play(state().current.player, 'price', { amount: (r+1)*500 });
      } else if (kind === 'auction') {
        host('award');
      } else {
        assert.equal(state().phase, 'read');
        host('open');
        play('a', 'buzz');
      }
      assert.equal(state().phase, 'answer');
      assert.equal(state().current.q, q);
      assert.equal(state().current.a, null);
      assert.equal(state('host').current.a, a);
      const { player, price: stake } = state().current;
      const expected = member(player).score + stake;
      host('grade', { correct: true });
      assert.equal(state().current.a, a);
      assert.equal(state().current.winner, player);
      assert.equal(state().chooser, player);
      assert.equal(member(player).score, expected);
      host('next');
    }
  }
  assert.equal(state().phase, 'bet');
  assert.equal(state().final.title, final.title);
  const original = Object.fromEntries(room.people.map(p => [p.id, p.score]));
  for (const { id } of state().final.entries) play(id, 'bet', { amount: original[id] });
  host('write');
  assert.equal(state().final.q, final.q);
  for (const { id } of state().final.entries) play(id, 'submit', { text: 'Пример' });
  host('judge');
  for (const { id } of state().final.entries) host('mark', { id, correct: id === 'a' });
  host('finish');
  assert.equal(state().phase, 'finished');
  assert.equal(state().final.a, final.a);
  for (const p of room.people) assert.equal(p.score, p.id === 'a' ? original.a*2 : 0);
  assert.equal(JSON.stringify(state()).includes('DO_NOT_SHARE'), false);
});

test('Board validation, role checks and a buzzer race, with retry limited to other players', () => {
  const { room, play, deny, host, state, member } = setup('a', 'b', 'c');
  const normal = first('normal');
  assert.throws(() => start(room, 'host'));
  start(room);
  assert.throws(() => start(room, 'c'));
  deny('b', 'pick', normal);
  deny('a', 'turn', { id: 'b' });
  deny('host', 'turn', { id: 'host' });
  deny('a', 'pick', { row: -1, col: 3 });
  deny('a', 'pick', { row: 1, col: 5 });
  deny('a', 'pick', { row: 2, col: '0' });
  deny('a', 'pick', { row: 1.5, col: 0 });
  assert.equal(state('host').current, null);
  play('a', 'pick', normal);
  deny('a', 'buzz');
  deny('a', 'open');
  host('open');
  deny('host', 'buzz');
  deny('x', 'buzz');
  play('b', 'buzz');
  deny('c', 'buzz');
  deny('b', 'grade', { correct: true });
  deny('host', 'grade', { correct: 1 });
  host('grade', { correct: false });
  const price = state().current.price;
  assert.equal(member('b').score, -price);
  assert.equal(state().phase, 'open');
  assert.equal(state().current.a, null);
  deny('b', 'buzz');
  play('c', 'buzz');
  host('grade', { correct: true });
  assert.equal(member('c').score, price);
  assert.equal(state().phase, 'reveal');
  deny('host', 'grade', { correct: true });
  deny('a', 'buzz');
  host('next');
  assert.equal(state().chooser, 'c');
  deny('c', 'pick', normal);
});

test('No correct answer keeps the original chooser, no finalist ends the game', () => {
  const { room, play, host, state } = setup('a', 'b');
  start(room, 'b');
  host('pick', first('normal'));
  host('open');
  for (const id of ['b', 'a']) {
    play(id, 'buzz');
    host('grade', { correct: false });
  }
  assert.equal(state().phase, 'reveal');
  assert.deepEqual(state().current.failed, ['b', 'a']);
  host('next');
  assert.equal(state().chooser, 'b');
  host('advance');
  host('advance');
  assert.equal(state().phase, 'finished');
  assert.deepEqual(state().final.entries, []);
});

test('Cat hides text until a different player locks a valid price and takes sole risk', () => {
  const { room, play, host, deny, state, member } = setup('a', 'b', 'c');
  start(room);
  play('a', 'pick', first('cat'));
  assert.equal(state().current.q, null);
  deny('a', 'give', { id:'a' });
  deny('a', 'give', { id:'host' });
  deny('b', 'give', { id:'c' });
  play('a', 'give', { id:'c' });
  assert.equal(state('host').current.q, null);
  assert.equal(state('host').current.a, null);
  deny('a', 'price', { amount: 100 });
  deny('c', 'price', { amount: 300 });
  play('c', 'price', { amount: 500 });
  deny('a', 'buzz');
  host('grade', { correct: false });
  assert.equal(state().phase, 'reveal');
  assert.equal(member('c').score, -500);
  assert.equal(state().chooser, 'a');
});

test('Auction validates legal raises, passing, hidden question and sole winner', () => {
  const { room, play, host, deny, state, member } = setup('a', 'b', 'c');
  start(room);
  for (const id of ['a','b','c']) member(id).score = 800;
  play('a', 'pick', first('auction'));
  assert.equal(state('host').current.q, null);
  assert.equal(state().current.player, 'a');
  deny('a', 'bid', { amount: 700 });
  deny('b', 'bid', { amount: state().current.price });
  deny('b', 'bid', { amount: 801 });
  deny('b', 'bid', { amount: 600.5 });
  deny('b', 'bid', { amount: '700' });
  play('b', 'bid', { amount: 600 });
  play('c', 'pass');
  deny('c', 'bid', { amount: 800 });
  play('a', 'bid', { amount: 700 });
  play('b', 'bid', { amount: 800 });
  deny('b', 'award');
  host('award');
  assert.equal(state().current.player, 'b');
  host('grade', { correct: false });
  assert.equal(state().phase, 'reveal');
  assert.equal(member('b').score, 0);
});

test('Private bets, answers and judging. Host can finish with one absent finalist', () => {
  const { room, play, host, deny, state, member } = setup('a','b','c','d');
  start(room);
  for (const id of ['a','b','c']) member(id).score = 300;
  host('advance');
  host('advance');
  assert.equal(state('host').final.q, null);
  assert.equal(state().final.entries.length, 3);
  deny('d','bet',{ amount: 1 });
  for (const invalid of [-1,0,301,3.5,'100',null,{},[],NaN]) deny('b','bet',{ amount: invalid });
  play('a','bet',{ amount: 250 });
  play('b','bet',{ amount: 66 });
  deny('a','bet',{ amount: 20 });
  assert.equal(state().final.entries[0].bet, 250);
  assert.equal(state('b').final.entries[0].bet, null);
  assert.equal(state('host').final.entries[0].bet, null);
  member('c').online = false;
  host('write');
  deny('b','submit',{ text:'  ' });
  deny('b','submit',{ text:'а'.repeat(301) });
  deny('d','submit',{ text:'abc' });
  play('a','submit',{ text:'  Секрет  ' });
  play('b','submit',{ text:'Другой' });
  deny('a','submit',{ text:'Замена' });
  assert.equal(state().final.entries[0].answer, 'Секрет');
  assert.equal(state('b').final.entries[0].answer, null);
  assert.equal(state('host').final.entries[0].answer, null);
  host('judge');
  assert.equal(state('host').final.entries[0].answer, 'Секрет');
  assert.equal(state('host').final.a, final.a);
  assert.equal(state().final.a, null);
  assert.equal(state('b').final.entries[0].answer, null);
  deny('host','mark',{ id:'c', correct:true });
  deny('a','mark',{ id:'a', correct:true });
  host('mark',{ id:'a', correct:false });
  host('mark',{ id:'a', correct:true });
  deny('host','finish');
  host('mark',{ id:'b', correct:false });
  assert.equal(state().final.entries[0].correct, null);
  assert.equal(member('a').score, 300);
  host('finish');
  assert.equal(state('b').final.entries[0].answer, 'Секрет');
  assert.equal(state('a').final.entries[1].bet, 66);
  assert.deepEqual(room.people.map(p => p.score), [0,550,234,299,0]);
  deny('host','finish');
});

test('Host controls, disconnects, one-player fallback, and state round trip', () => {
  const { room, host, play, state, member, deny } = setup('a', 'b');
  start(room);
  host('turn',{ id:'b' });
  host('pick', first('cat'));
  host('give',{ id:'a' });
  member('a').online = false;
  deny('a', 'price', { amount:100 });
  host('price', { amount:100 });
  host('close');
  host('next');
  member('b').online = false;
  member('a').online = true;
  host('pick', first('normal'));
  host('open');
  host('close');
  host('next');
  assert.equal(state().chooser, 'a');
  play('a', 'pick', itemsOf(0).filter(i => i.kind === 'cat')[1]);
  assert.equal(state().phase, 'read');
  const before = state();
  room.g = JSON.parse(JSON.stringify(room.g));
  assert.deepEqual(state(), before);
  host('open');
  play('a','buzz');
  host('grade',{ correct:true });
  assert.equal(state().phase, 'reveal');
});

test('Every themed board has 40 graded cells, two cats and one auction per round, plus a private final', () => {
  const decks=JSON.parse(readFileSync(new URL('./quiz-packs.json',import.meta.url),'utf8'));
  assert.deepEqual(Object.keys(decks).sort(),['cinema','classic','newyear','science']);
  const unique=new Set();
  for(const [key,deck] of Object.entries(decks)){
    const {room,state,host,play}=setup('a','b');
    room.quizPack=key;
    start(room,'a');
    for(const [r,topics] of deck.rounds.entries()){
      assert.equal(state().round,r);
      assert.deepEqual(state().board.map(t=>t.title),topics.map(t=>t.title));
      const cells=topics.flatMap(t=>t.items);
      assert.equal(cells.filter(q=>q.kind==='cat').length,2);
      assert.equal(cells.filter(q=>q.kind==='auction').length,1);
      for(const [row,topic] of topics.entries()){
        for(const [col,card] of topic.items.entries()){
          unique.add(card.q.trim().toLowerCase());
          assert.equal(state().board[row].cells[col].price,100*(r+1)*(col+1));
          host('pick',{row,col});
          if(card.kind==='cat'){
            host('give',{id:state().chooser==='a'?'b':'a'});
            host('price',{amount:100*(r+1)});
          }else if(card.kind==='auction'){
            host('award');
          }else{
            host('open');
            play('a','buzz');
          }
          assert.equal(state().current.q,card.q);
          assert.equal(state().current.a,null);
          assert.equal(state('host').current.a,card.a);
          host('grade',{correct:true});
          assert.equal(state().current.a,card.a);
          host('next');
        }
      }
    }
    unique.add(deck.final.q.trim().toLowerCase());
    assert.equal(state().final.title,deck.final.title);
    assert.equal(state().final.q,null);
    host('write');
    assert.equal(state().final.q,deck.final.q);
    assert.equal(state().final.a,null);
    host('judge');
    assert.equal(state('host').final.a,deck.final.a);
    host('finish');
    assert.equal(state().final.a,deck.final.a);
  }
  assert.equal(unique.size,164);
});
