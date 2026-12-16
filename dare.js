import { randomInt } from 'node:crypto';

const packSize = 60;
const maxBid = 20;
const historyKey = room => room.dareSpicy === true ? 'dareSpicyUsed' : 'dareUsed';
const online = room => room.people.filter(p => p.online);
const person = (room, id) => room.people.find(p => p.id === id);

function check(ok, message = 'Это действие сейчас недоступно.') {
  if (!ok) throw new Error(message);
}

// Draw a fresh cycle only after seeing the whole pack. Also exclude cards
// already in this party if the last cycle ends partway through it.
function makeDeck(prompts, count, history) {
  const seen = new Set(history);
  const available = prompts.map((prompt, i) => ({ prompt, i }));
  const deck = [];
  while (deck.length < count) {
    if (seen.size === packSize) seen.clear();
    const choices = available.filter(c => !seen.has(c.i) && (deck.length || c.i !== history.at(-1)));
    const card = choices[randomInt(choices.length)];
    deck.push(card);
    available.splice(available.indexOf(card), 1);
    seen.add(card.i);
  }
  return deck;
}

function phase(g, name, now, clockMs = 0) {
  g.phase = name;
  g.clockMs = clockMs;
  g.deadline = clockMs ? now + clockMs : null;
  g.heldMs = null;
  g.pausedJudge = null;
}

function remaining(g, now) {
  if (!g.clockMs) return 0;
  return g.heldMs ?? Math.max(0, Math.min(g.clockMs, g.deadline - now));
}

function pause(g, now) {
  g.heldMs = remaining(g, now);
  g.deadline = null;
}

function advance(room, now, finish = false) {
  const g = room.g;
  g.result = null;
  if (finish || g.number === g.count) {
    g.deck = [];
    return phase(g, 'finished', now);
  }
  const { prompt, i } = g.deck.shift();
  const history = room[historyKey(room)];
  if (history.length === packSize) history.length = 0;
  history.push(i);
  const active = online(room);
  g.participants = (active.length >= 3 ? active : room.people).map(p => p.id);
  g.number++;
  g.prompt = prompt;
  g.bids = [];
  g.passed = [];
  g.leader = null;
  g.judge = null;
  g.bid = 0;
  g.answers = 0;
  phase(g, 'bidding', now, 20_000);
}

export function startDare(room, prompts, now = Date.now()) {
  const count = room.dareRounds ?? 10;
  check(!room.g, 'Игра уже началась.');
  check([5, 10, 15].includes(count), 'Выбери 5, 10 или 15 раундов.');
  check(Array.isArray(prompts) && prompts.length === packSize &&
    prompts.every(p => typeof p === 'string' && p.trim()) &&
    new Set(prompts.map(p => p.trim())).size === packSize, 'Для игры нужно 60 разных заданий.');
  const active = online(room);
  check(active.length >= 3 && active.some(p => p.id === room.host),
    'Нужны ведущий и хотя бы два игрока на связи.');
  const history = room[historyKey(room)] ??= [];
  room.g = { mode: 'dare', number: 0, count, deck: makeDeck(prompts, count, history) };
  for (const p of room.people) p.score = 0;
  advance(room, now);
}

function result(g, now, reason, delta = 0) {
  g.result = { reason, delta };
  phase(g, 'result', now);
}

// Keep a substitute in charge until the end of the attempt, even if the
// original judge reconnects in the middle of counting answers.
function assignJudge(room) {
  const g = room.g;
  const others = online(room).filter(p => p.id !== g.leader);
  if (others.some(p => p.id === g.judge)) return false;
  const judge = others.find(p => p.id === room.host) ?? others[0];
  const next = judge?.id ?? null;
  if (next === g.judge) return false;
  g.judge = next;
  return true;
}

function bothOnline(room) {
  return person(room, room.g.leader)?.online && person(room, room.g.judge)?.online;
}

function closeBidding(room, now) {
  const g = room.g;
  if (!g.bid) return result(g, now, 'empty');
  assignJudge(room);
  phase(g, 'ready', now);
}

export function presenceDare(room, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'dare' || !['ready', 'countdown', 'speaking', 'review'].includes(g.phase)) return false;
  // A judge can refresh the page during a manual break without giving up
  // the controls. Once a substitute resumes the timer, the role is locked.
  if (g.pausedJudge && g.judge !== g.pausedJudge && person(room, g.pausedJudge)?.online) {
    g.judge = g.pausedJudge;
    return true;
  }
  if (bothOnline(room)) return false;
  let changed = false;
  if (g.phase === 'countdown') {
    phase(g, 'ready', now);
    changed = true;
  } else if (g.phase === 'speaking' && g.heldMs === null) {
    if (now >= g.deadline) phase(g, 'review', now);
    else pause(g, now);
    changed = true;
  }
  return assignJudge(room) || changed;
}

export function tickDare(room, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'dare' || g.deadline === null || now < g.deadline) return false;
  if (g.phase === 'bidding') closeBidding(room, now);
  else if (g.phase === 'countdown') {
    if (!bothOnline(room)) return presenceDare(room, now);
    // Even a delayed server tick gives the speaker a full 20 seconds.
    phase(g, 'speaking', now, 20_000);
  } else if (g.phase === 'speaking') {
    phase(g, 'review', now);
    assignJudge(room);
  } else return false;
  return true;
}

function bid(room, id, m, now) {
  const g = room.g;
  check(g.phase === 'bidding' && g.heldMs === null);
  check(g.participants.includes(id), 'Ты сможешь сделать ставку со следующего раунда.');
  check(id !== g.leader, 'Твоя ставка пока самая высокая.');
  check(!g.passed.includes(id), 'Ты уже спасовал.');
  if (m.type === 'raiseDare') {
    check(Number.isInteger(m.amount) && m.amount >= 2 && m.amount <= maxBid && m.amount > g.bid,
      'Ставка должна быть от 2 до 20 и выше текущей.');
    g.bid = m.amount;
    g.leader = id;
    g.bids.push({ id, amount: m.amount });
    phase(g, 'bidding', now, 8_000);
  } else g.passed.push(id);
  if (g.bid === maxBid || g.participants.every(p => p === g.leader || g.passed.includes(p))) {
    closeBidding(room, now);
  }
}

export function actDare(room, id, m, now = Date.now()) {
  const g = room.g;
  check(g?.mode === 'dare' && person(room, id)?.online && typeof m?.type === 'string');
  check(g.deadline === null || now < g.deadline, 'Время вышло.');
  const host = id === room.host;
  const judge = id === g.judge;
  const canPause = (host && g.phase === 'bidding') || ((host || judge) && g.phase === 'speaking');
  switch (m.type) {
    case 'raiseDare':
    case 'passDare':
      return bid(room, id, m, now);
    case 'closeDare':
      check(host && g.phase === 'bidding' && g.bid);
      check(m.amount === g.bid, 'Ставка выросла. Подтверди закрытие торгов ещё раз.');
      return closeBidding(room, now);
    case 'startDareClock':
      check(g.phase === 'ready' && (judge || id === g.leader));
      check(bothOnline(room), 'Для старта нужны судья и отвечающий на связи.');
      return phase(g, 'countdown', now, 3_000);
    case 'pauseDare':
      check(canPause && g.heldMs === null);
      if (g.phase === 'speaking') g.pausedJudge = g.judge;
      return pause(g, now);
    case 'resumeDare':
      check(canPause && g.heldMs !== null);
      check(g.phase !== 'speaking' || bothOnline(room), 'Дождись возвращения судьи и отвечающего.');
      g.deadline = now + g.heldMs;
      g.heldMs = null;
      g.pausedJudge = null;
      return;
    case 'countDare':
      check(judge && (g.phase === 'review' || (g.phase === 'speaking' && g.heldMs === null)));
      check(m.delta === 1 || m.delta === -1);
      check(g.answers + m.delta >= 0 && g.answers + m.delta <= maxBid);
      g.answers += m.delta;
      return;
    case 'stopDare':
      check(judge && g.phase === 'speaking');
      return phase(g, 'review', now);
    case 'settleDare': {
      check(judge && g.phase === 'review');
      const delta = g.answers >= g.bid ? g.bid : -g.bid;
      person(room, g.leader).score += delta;
      return result(g, now, 'scored', delta);
    }
    case 'undoDare':
      check(host && g.phase === 'result' && g.result.reason === 'scored');
      person(room, g.leader).score -= g.result.delta;
      g.result = null;
      assignJudge(room);
      return phase(g, 'review', now);
    case 'skipDare':
      check(host && g.phase !== 'finished' && g.phase !== 'result');
      return result(g, now, 'skipped');
    case 'nextDare':
    case 'endDare':
      check(host && g.phase === 'result');
      return advance(room, now, m.type === 'endDare');
    default: throw new Error('Неизвестное действие.');
  }
}

export function viewDare(room, id, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'dare') return null;
  return {
    mode: g.mode, phase: g.phase, number: g.number, count: g.count, prompt: g.prompt,
    participants: [...g.participants], passed: [...g.passed],
    bids: g.bids.map(b => ({ ...b })), leader: g.leader, bid: g.bid, judge: g.judge,
    answers: g.answers, remainingMs: remaining(g, now), clockMs: g.clockMs,
    paused: g.heldMs !== null, result: g.result && { ...g.result }
  };
}
