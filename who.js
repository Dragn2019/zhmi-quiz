import { randomInt } from 'node:crypto';

const categories = [0, 1, 2, 3];
const rounds = 15;
const defenseMs = 20_000;
const online = room => room.people.filter(p => p.online);
const pick = items => items[randomInt(items.length)];

function check(ok, message = 'Это действие сейчас недоступно.') {
  if (!ok) throw new Error(message);
}

// Each block of four has one question per award. Prioritize less-played
// categories at the start of each block, even after a shortened party.
function makeDeck(prompts, history) {
  const seen = new Set(history);
  const played = categories.map(cat => history.filter(i => prompts[i].cat === cat).length);
  const pool = prompts.map(({ q, cat }, i) => ({ q, cat, i }));
  const deck = [];
  while (deck.length < rounds) {
    const order = categories.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.sort((a, b) => played[a] - played[b]);
    for (const cat of order) {
      if (seen.size === prompts.length) seen.clear();
      const card = pick(pool.filter(c => c.cat === cat && !seen.has(c.i) &&
        !deck.includes(c) && (deck.length || c.i !== history.at(-1))));
      deck.push(card);
      seen.add(card.i);
      played[cat]++;
      if (deck.length === rounds) break;
    }
  }
  return deck;
}

function advance(room, finish = false) {
  const g = room.g;
  g.ballots = [];
  g.deadline = null;
  g.heldMs = null;
  if (finish || g.number === g.count) {
    g.phase = 'finished';
    g.deck = [];
    return;
  }
  const { q, cat, i } = g.deck.shift();
  // Only cards actually shown are considered played, including skipped cards.
  if (room.whoUsed.length === 100) room.whoUsed = [];
  room.whoUsed.push(i);
  g.phase = 'nominate';
  g.prompt = q;
  g.cat = cat;
  g.number++;
  // Keep the ballot stable if someone drops out. When most players are
  // reconnecting, include the full room so they can play on this question.
  const active = online(room);
  g.participants = (active.length >= 3 ? active : room.people).map(p => p.id);
}

export function startWho(room, prompts) {
  check(!room.g, 'Игра уже началась.');
  check(Array.isArray(prompts) && prompts.length === 100 &&
    prompts.every(p => typeof p?.q === 'string' && p.q.trim() && categories.includes(p.cat)) &&
    new Set(prompts.map(p => p.q.trim())).size === prompts.length &&
    categories.every(cat => prompts.filter(p => p.cat === cat).length === 25),
    'Для игры нужно по 25 разных вопросов на каждую номинацию.');
  const active = online(room);
  check(active.length >= 3 && active.some(p => p.id === room.host),
    'Нужны ведущий и хотя бы два игрока на связи.');
  room.whoUsed ??= [];
  room.g = {
    mode: 'who', number: 0, count: rounds, revealVotes: room.revealVotes === true,
    deck: makeDeck(prompts, room.whoUsed),
    totals: room.people.map(p => ({ id: p.id, received: categories.map(() => 0) }))
  };
  for (const p of room.people) p.score = 0;
  advance(room);
}

function tally(g, now) {
  check(g.ballots.length, 'Сначала нужен хотя бы один голос.');
  for (const { target } of g.ballots) {
    g.totals.find(t => t.id === target).received[g.cat]++;
  }
  g.phase = 'defend';
  g.deadline = now + defenseMs;
}

// Called both after a vote and when a missing voter goes offline.
export function presenceWho(room, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'who' || g.phase !== 'nominate' || g.ballots.length < 2) return false;
  const here = online(room).filter(p => g.participants.includes(p.id));
  if (!here.length || !here.every(p => g.ballots.some(v => v.id === p.id))) return false;
  tally(g, now);
  return true;
}

export function tickWho(room, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'who' || g.phase !== 'defend' || g.heldMs !== null || now < g.deadline) return false;
  advance(room);
  return true;
}

function remaining(g, now) {
  if (g.phase !== 'defend') return 0;
  return g.heldMs ?? Math.max(0, Math.min(defenseMs, g.deadline - now));
}

export function actWho(room, id, m, now = Date.now()) {
  const g = room.g;
  check(g?.mode === 'who' && room.people.some(p => p.id === id && p.online) &&
    m && typeof m === 'object');
  if (m.type === 'nominate') {
    check(g.phase === 'nominate');
    check(g.participants.includes(id), 'Ты сможешь проголосовать со следующего вопроса.');
    check(!g.ballots.some(v => v.id === id), 'Твой голос уже принят.');
    check(g.participants.includes(m.id), 'Выбери участника этого раунда.');
    check(m.id !== id, 'За себя голосовать нельзя.');
    g.ballots.push({ id, target: m.id });
    presenceWho(room, now);
    return;
  }
  check(id === room.host, 'Доступно только ведущему.');
  if (g.phase === 'nominate') {
    if (m.type === 'tally') return tally(g, now);
    if (m.type === 'skipWho') return advance(room);
  }
  check(g.phase === 'defend');
  switch (m.type) {
    case 'pauseClock':
      check(g.heldMs === null && now < g.deadline);
      g.heldMs = remaining(g, now);
      g.deadline = null;
      return;
    case 'resumeClock':
      check(g.heldMs !== null);
      g.deadline = now + g.heldMs;
      g.heldMs = null;
      return;
    case 'nextWho': return advance(room);
    case 'endWho': return advance(room, true);
    default: throw new Error('Это действие сейчас недоступно.');
  }
}

function winners(rows) {
  const total = Math.max(0, ...rows.map(row => row.total));
  const leaders = total ? rows.filter(row => row.total === total).map(row => row.id) : [];
  return { total, leaders };
}

export function viewWho(room, id, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'who') return null;
  const results = g.phase !== 'defend' ? [] : g.participants.map(target => {
    const voters = g.ballots.filter(v => v.target === target).map(v => v.id);
    return { id: target, total: voters.length, voters: g.revealVotes ? voters : null };
  }).sort((a, b) => b.total - a.total);
  const awards = g.phase !== 'finished' ? [] : categories.map(cat => ({
    cat, ...winners(g.totals.map(t => ({ id: t.id, total: t.received[cat] })))
  }));
  return {
    mode: g.mode, phase: g.phase, number: g.number, count: g.count,
    prompt: g.prompt, cat: g.cat, revealVotes: g.revealVotes,
    participants: [...g.participants], voted: g.ballots.map(v => v.id),
    mine: g.ballots.find(v => v.id === id)?.target ?? null,
    results, leaders: winners(results).leaders, awards,
    remainingMs: remaining(g, now), paused: g.heldMs !== null
  };
}
