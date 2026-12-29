import { randomInt } from 'node:crypto';

const ranks = '23456789TJQKA';
const deck = [...ranks].flatMap(rank => [...'shdc'].map(suit => rank + suit));
const rank = card => ranks.indexOf(card[0]) + 2;
const single = 'двойка тройка четвёрка пятёрка шестёрка семёрка восьмёрка девятка десятка валет дама король туз'.split(' ');
const plural = 'двойки тройки четвёрки пятёрки шестёрки семёрки восьмёрки девятки десятки валеты дамы короли тузы'.split(' ');
const group = 'двоек троек четвёрок пятёрок шестёрок семёрок восьмёрок девяток десяток валетов дам королей тузов'.split(' ');

function check(ok, message = 'Сейчас так сделать нельзя.') {
  if (!ok) throw new Error(message);
}

function shuffle(items) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function describe(kind, [high, second]) {
  const a = high - 2, b = second - 2;
  switch (kind) {
    case 8: return high === 14 ? 'Роял-флеш' : 'Стрит-флеш · ' + single[a];
    case 7: return 'Каре ' + group[a];
    case 6: return 'Фулл-хаус · ' + plural[a] + ' и ' + plural[b];
    case 5: return 'Флеш · ' + single[a];
    case 4: return 'Стрит · ' + single[a];
    case 3: return 'Тройка ' + group[a];
    case 2: return 'Две пары · ' + plural[a] + ' и ' + plural[b];
    case 1: return 'Пара ' + group[a];
    default: return 'Старшая карта · ' + single[a];
  }
}

function five(cards) {
  const counts = new Map();
  for (const card of cards) counts.set(rank(card), (counts.get(rank(card)) || 0) + 1);
  // Groups go first, then kickers, each in descending rank order.
  const values = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || b - a);
  const [high, second] = values;
  const flush = cards.every(c => c[1] === cards[0][1]);
  const wheel = values.length === 5 && high === 14 && second === 5;
  const straight = values.length === 5 && (wheel || high - values[4] === 4);
  if (wheel) values.push(values.shift());

  let kind = 0;
  if (straight && flush) kind = 8;
  else if (counts.get(high) === 4) kind = 7;
  else if (counts.get(high) === 3 && counts.get(second) === 2) kind = 6;
  else if (flush) kind = 5;
  else if (straight) kind = 4;
  else if (counts.get(high) === 3) kind = 3;
  else if (counts.get(second) === 2) kind = 2;
  else if (counts.get(high) === 2) kind = 1;

  // Fixed-width base-15 digits compare category, ranks, then every kicker.
  // Neither suits nor unused pocket cards can break a tie.
  let score = kind;
  for (let i = 0; i < 5; i++) score = score * 15 + (values[i] ?? 0);
  return { score, kind, values };
}

export function evaluateRadio(cards) {
  check(Array.isArray(cards) && cards.length >= 5 && cards.length <= 7 &&
    cards.every(card => deck.includes(card)) && new Set(cards).size === cards.length,
  'Нужны от пяти до семи разных карт.');
  // At most 21 five-card subsets. A hand may use zero, one or both private cards.
  let winner;
  function choose(start, hand) {
    if (hand.length === 5) {
      const result = five(hand);
      if (!winner || result.score > winner.score) winner = { ...result, hand };
      return;
    }
    for (let i = start; i <= cards.length - (5 - hand.length); i++) choose(i + 1, [...hand, cards[i]]);
  }
  choose(0, []);
  const { score, kind, values, hand } = winner;
  const best = hand.sort((a, b) => values.indexOf(rank(a)) - values.indexOf(rank(b)));
  return { score, best, label: describe(kind, values) };
}

function deal(g) {
  const cards = shuffle(deck);
  g.number++;
  g.phase = 'signalRadio';
  g.hands = Object.fromEntries(g.players.map(id => [id, cards.splice(0, 2)]));
  g.community = cards.splice(0, 3);
  g.upcoming = cards.splice(0, 2);
  g.signals = {};
  g.shifts = {};
  g.ready = [];
  g.order = [];
  g.result = null;
}

export function startRadio(r) {
  check(!r.g, 'Партия уже идёт.');
  const players = r.people.map(p => p.id);
  check(players.length >= 2 && players.length <= 6 && players.includes(r.host) &&
    r.people.every(p => !p.spectator), 'Нужно от двух до шести игроков вместе с ведущим.');
  check(r.people.every(p => p.online), 'Дождитесь всех игроков или освободите пустые места.');
  r.g = { mode: 'radio', players, number: 0, wins: 0, losses: 0, shield: true };
  deal(r.g);
}

function transmit(g, id, value) {
  const first = g.phase === 'signalRadio';
  check((first ? [0, 1, 2] : [-1, 0, 1]).includes(value), 'Выбери один из трёх сигналов.');
  const signals = first ? g.signals : g.shifts;
  signals[id] = value;
  g.ready = g.players.filter(p => Object.hasOwn(signals, p));
  if (g.ready.length !== g.players.length) return;
  g.ready = [];
  g.community.push(g.upcoming.shift());
  g.phase = first ? 'shiftRadio' : 'tuneRadio';
  if (!first) {
    const level = p => g.signals[p] + g.shifts[p];
    g.order = shuffle(g.players).sort((a, b) => level(a) - level(b));
  }
}

function resolve(g) {
  const scores = new Map();
  const hands = Object.fromEntries(g.players.map(id => {
    const hand = g.hands[id];
    const { score, best, label } = evaluateRadio([...g.community, ...hand]);
    scores.set(id, score);
    return [id, { hand: [...hand], best, label }];
  }));
  // A tie is valid in either order. Count every reversed pair, not only
  // adjacent drops: one badly misplaced player can create several inversions.
  const wrong = new Set();
  let inversions = 0;
  for (let i = 0; i < g.order.length; i++) {
    for (const b of g.order.slice(i + 1)) {
      const a = g.order[i];
      if (scores.get(a) <= scores.get(b)) continue;
      wrong.add(a);
      wrong.add(b);
      inversions++;
    }
  }
  const saved = g.shield && inversions === 1;
  const success = inversions === 0 || saved;
  if (saved) g.shield = false;
  if (success) g.wins++;
  else g.losses++;
  g.result = {
    success, saved, hands,
    correct: [...g.order].sort((a, b) => scores.get(a) - scores.get(b)),
    wrong: g.order.filter(id => wrong.has(id))
  };
  g.phase = g.wins === 3 || g.losses === 3 ? 'finished' : 'resultRadio';
}

export function actRadio(r, id, m) {
  const g = r.g;
  check(g?.mode === 'radio' && g.players.includes(id) && r.people.some(p => p.id === id && p.online));
  switch (m?.type) {
    case 'signalRadio':
    case 'shiftRadio':
      check(m.type === g.phase);
      return transmit(g, id, m.value);
    case 'swapRadio': {
      check(g.phase === 'tuneRadio');
      const from = g.order.indexOf(id), to = g.order.indexOf(m.id);
      check(to >= 0 && from !== to, 'Выбери другого участника.');
      [g.order[from], g.order[to]] = [g.order[to], g.order[from]];
      g.ready = [];
      return;
    }
    case 'readyRadio':
      check(g.phase === 'tuneRadio' && typeof m.ready === 'boolean');
      if (m.ready && !g.ready.includes(id)) g.ready.push(id);
      if (!m.ready) g.ready = g.ready.filter(p => p !== id);
      if (g.ready.length === g.players.length) resolve(g);
      return;
    case 'nextRadio':
      check(g.phase === 'resultRadio' && r.host === id);
      return deal(g);
    default: throw new Error('Неизвестное действие.');
  }
}

function visible(values, id, privatePhase) {
  if (!privatePhase) return { ...values };
  return Object.hasOwn(values, id) ? { [id]: values[id] } : {};
}

export function viewRadio(r, id) {
  const g = r.g;
  if (g?.mode !== 'radio' || !g.players.includes(id)) return null;
  const hand = g.hands[id];
  const { label, best } = g.result?.hands[id] ?? evaluateRadio([...g.community, ...hand]);
  return {
    mode: g.mode, phase: g.phase, players: [...g.players], number: g.number,
    wins: g.wins, losses: g.losses, shield: g.shield,
    community: [...g.community], hand: [...hand], label, best: [...best],
    signals: visible(g.signals, id, g.phase === 'signalRadio'),
    shifts: visible(g.shifts, id, g.phase === 'shiftRadio'),
    ready: [...g.ready], order: [...g.order],
    result: g.result && structuredClone(g.result)
  };
}
