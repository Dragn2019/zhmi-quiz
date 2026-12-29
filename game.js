import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { sample } from './sample.js';

function getPack() {
  const packed = process.env.QUIZ_PACK;
  if (!packed) {
    if (process.env.NODE_ENV === 'production') throw new Error('Missing QUIZ_PACK');
    return sample;
  }
  try {
    return JSON.parse(gunzipSync(Buffer.from(packed, 'base64'), { maxOutputLength: 1024*1024 }).toString('utf8'));
  } catch {
    throw new Error('Invalid QUIZ_PACK');
  }
}
// Personal questions stay in QUIZ_PACK. Never send the full decks to a browser.
const packs = new Map([
  ['personal', getPack()],
  ...Object.entries(JSON.parse(readFileSync(new URL('./quiz-packs.json', import.meta.url), 'utf8')))
]);
export const hasQuizPack = key => packs.has(key);
const selectedPack = room => packs.get(room.quizPack ?? 'personal');
const notEmpty = s => typeof s === 'string' && s.trim().length > 0;
const question = item => notEmpty(item.q) && notEmpty(item.a);
const size = 20;
const priceAt = (round, col) => (round + 1) * (col + 1) * 100;
const cell = (row, col) => row * 5 + col;

function check(ok, message = 'Это действие сейчас недоступно.') {
  if (!ok) throw new Error(message);
}

// Fail before opening a room if a later edit left an unusable question.
for (const pack of packs.values()) {
  const { rounds } = pack;
  check(rounds.length === 2 && rounds.every(round =>
    round.length === 4 && round.every(topic =>
      notEmpty(topic.title) && topic.items.length === 5 && topic.items.every(item =>
        question(item) && ['normal', 'cat', 'auction'].includes(item.kind)
      )
    )
  ) && notEmpty(pack.final.title) && question(pack.final), 'Проверьте темы и вопросы в пакете.');
}

const players = room => room.people.filter(p => p.id !== room.host);
const newRound = (round, chooser) => ({
  round, chooser, phase: 'board', used: [], current: null, final: null
});

export function start(room, firstId) {
  check(!room.g, 'Игра уже началась.');
  check(selectedPack(room), 'Выберите набор вопросов.');
  const available = players(room).filter(p => p.online);
  const first = firstId == null ? available[0] : available.find(p => p.id === firstId);
  check(first, 'Выберите игрока на связи.');
  for (const p of room.people) p.score = 0;
  room.g = newRound(0, first.id);
}

function advance(room) {
  const g = room.g;
  const roster = players(room);
  if (g.round === 0) {
    const first = roster.filter(p => p.online).sort((a, b) => a.score - b.score)[0];
    room.g = newRound(1, first?.id ?? g.chooser);
    return;
  }
  g.current = null;
  g.final = {
    entries: roster.filter(p => p.score > 0).map(({ id }) =>
      ({ id, bet: null, answer: null, correct: null }))
  };
  g.phase = g.final.entries.length ? 'bet' : 'finished';
}

function pick(room, row, col) {
  const g = room.g;
  check(Number.isInteger(row) && row >= 0 && row < 4 &&
        Number.isInteger(col) && col >= 0 && col < 5, 'Такой ячейки нет.');
  const index = cell(row, col);
  check(!g.used.includes(index), 'Этот вопрос уже разыгран.');
  let { kind } = selectedPack(room).rounds[g.round][row].items[col];
  if (kind === 'cat' && !players(room).some(p => p.online && p.id !== g.chooser)) {
    kind = 'normal'; // Solo play or everyone else is temporarily offline.
  }
  g.used.push(index);
  g.current = {
    row, col, kind, price: priceAt(g.round, col), by: g.chooser,
    player: kind === 'auction' ? g.chooser : null,
    failed: [], winner: null, passed: []
  };
  g.phase = kind === 'normal' ? 'read' : kind;
}

function grade(room, correct) {
  const g = room.g;
  const c = g.current;
  const respondent = players(room).find(p => p.id === c.player);
  check(respondent && typeof correct === 'boolean');
  respondent.score += correct ? c.price : -c.price;
  g.phase = 'reveal';
  if (correct) {
    c.winner = respondent.id;
    g.chooser = respondent.id;
  } else {
    c.failed.push(respondent.id);
    // Keep disconnected players eligible until the host explicitly closes the question.
    if (c.kind === 'normal' && players(room).some(p => !c.failed.includes(p.id))) {
      c.player = null;
      g.phase = 'open';
    }
  }
}

// All commands are synchronous. Validate permissions, turn and values before mutating.
export function act(room, actorId, msg) {
  const g = room.g;
  const actor = room.people.find(p => p.id === actorId);
  check(g && actor?.online && msg && typeof msg === 'object');
  const host = actorId === room.host;
  const c = g.current;
  const onlineOpponent = id => players(room).some(p => p.id === id && p.online);
  const phase = expected => check(g.phase === expected);
  const hostOnly = () => check(host, 'Доступно только ведущему.');
  const entries = g.final?.entries;
  const entry = entries?.find(e => e.id === actorId);

  switch (msg.type) {
    case 'turn':
      hostOnly();
      phase('board');
      check(onlineOpponent(msg.id), 'Этот игрок не в сети.');
      g.chooser = msg.id;
      break;
    case 'advance':
      hostOnly();
      phase('board');
      advance(room);
      break;
    case 'pick':
      phase('board');
      check(host || actorId === g.chooser, 'Сейчас выбирает другой игрок.');
      pick(room, msg.row, msg.col);
      break;
    case 'give':
      phase('cat');
      check(host || actorId === c.by);
      check(msg.id !== c.by && onlineOpponent(msg.id), 'Выберите другого игрока на связи.');
      c.player = msg.id;
      g.phase = 'price';
      break;
    case 'price':
      phase('price');
      check(host || actorId === c.player);
      check([priceAt(g.round, 0), priceAt(g.round, 4)].includes(msg.amount));
      c.price = msg.amount;
      g.phase = 'answer';
      break;
    case 'pass':
    case 'bid':
      phase('auction');
      check(!host && c.player !== actorId && !c.passed.includes(actorId));
      if (msg.type === 'pass') {
        c.passed.push(actorId);
      } else {
        check(Number.isSafeInteger(msg.amount) && msg.amount > c.price && msg.amount <= actor.score,
          'Ставка должна быть выше текущей и не больше вашего счёта.');
        c.price = msg.amount;
        c.player = actorId;
      }
      break;
    case 'award':
      hostOnly();
      phase('auction');
      g.phase = 'answer';
      break;
    case 'open':
      hostOnly();
      phase('read');
      g.phase = 'open';
      break;
    case 'buzz':
      phase('open');
      check(!host && !c.failed.includes(actorId), 'Вы уже отвечали на этот вопрос.');
      c.player = actorId;
      g.phase = 'answer';
      break;
    case 'grade':
      hostOnly();
      phase('answer');
      grade(room, msg.correct);
      break;
    case 'close':
      hostOnly();
      check(c && g.phase !== 'reveal');
      g.phase = 'reveal';
      break;
    case 'next':
      hostOnly();
      phase('reveal');
      if (g.used.length === size) {
        advance(room);
      } else {
        g.current = null;
        g.phase = 'board';
        if (!onlineOpponent(g.chooser)) {
          g.chooser = players(room).find(p => p.online)?.id ?? g.chooser;
        }
      }
      break;
    case 'bet':
      phase('bet');
      check(entry && entry.bet === null);
      check(Number.isSafeInteger(msg.amount) && msg.amount >= 1 && msg.amount <= actor.score,
        'Ставка должна быть целым числом от 1 до вашего количества баллов.');
      entry.bet = msg.amount;
      break;
    case 'write':
      hostOnly();
      phase('bet');
      for (const e of entries) e.bet ??= 1;
      g.phase = 'write';
      break;
    case 'submit':
      phase('write');
      check(entry && entry.answer === null);
      check(notEmpty(msg.text) && msg.text.trim().length <= 300, 'Введите ответ от 1 до 300 символов.');
      entry.answer = msg.text.trim();
      break;
    case 'judge':
      hostOnly();
      phase('write');
      for (const e of entries) if (!e.answer) e.correct = false;
      g.phase = 'judge';
      break;
    case 'mark': {
      hostOnly();
      phase('judge');
      const target = entries.find(e => e.id === msg.id);
      check(target?.answer && typeof msg.correct === 'boolean');
      target.correct = msg.correct;
      break;
    }
    case 'finish':
      hostOnly();
      phase('judge');
      check(entries.every(e => e.correct !== null), 'Проверьте все ответы.');
      for (const p of players(room)) {
        const e = entries.find(e => e.id === p.id);
        if (e) p.score += e.correct ? e.bet : -e.bet;
      }
      g.phase = 'finished';
      break;
    default:
      throw new Error('Неизвестное действие.');
  }
}

// Only this projection goes to clients. Keep the pack and raw final entries on the server.
export function view(room, actorId) {
  const g = room.g;
  if (!g) return null;
  const host = actorId === room.host;
  const { phase, round, chooser } = g;
  const pack = selectedPack(room);
  const board = pack.rounds[round].map(({ title, items }, row) => ({
    title,
    cells: items.map((_, col) => ({
      price: priceAt(round, col),
      used: g.used.includes(cell(row, col))
    }))
  }));
  const c = g.current;
  let current = null;
  let final = null;
  if (c) {
    const topic = pack.rounds[round][c.row];
    const item = topic.items[c.col];
    const visible = ['read', 'open', 'answer', 'reveal'].includes(phase);
    current = {
      ...c, failed: [...c.failed], passed: [...c.passed], title: topic.title,
      q: visible ? item.q : null,
      a: phase === 'reveal' || (host && visible) ? item.a : null
    };
  }
  if (g.final) {
    const reviewing = phase === 'finished' || (phase === 'judge' && host);
    final = {
      title: pack.final.title,
      q: phase === 'bet' ? null : pack.final.q,
      a: reviewing ? pack.final.a : null,
      entries: g.final.entries.map(({ id, bet, answer, correct }) => ({
        id, betSent: bet !== null, answerSent: answer !== null,
        bet: reviewing || id === actorId ? bet : null,
        answer: reviewing || id === actorId ? answer : null,
        correct: reviewing ? correct : null
      }))
    };
  }
  return { phase, round, chooser, board, remaining: size - g.used.length, current, final };
}
