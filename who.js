import { randomInt } from 'node:crypto';

const categories = [0, 1, 2, 3];
const rounds = 15;
const durations = { defend: 20_000, verdict: 12_000, outcome: 6_000 };
const multiplier = g => g.number > rounds - 3 ? 2 : 1;
const historyKey = room => room.spicy === true ? 'spicyUsed' : 'whoUsed';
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

function resetRound(g) {
  g.candidates = [...g.participants];
  g.eligible = [...g.participants];
  g.results = [];
  g.defendant = null;
  g.byLot = false;
  g.verdict = null;
}

function advance(room, finish = false) {
  const g = room.g;
  g.ballots = [];
  g.deadline = null;
  g.heldMs = null;
  if (finish || g.number === g.count) {
    g.phase = 'finished';
    g.deck = [];
    resetRound(g);
    g.eligible = [];
    return;
  }
  const { q, cat, i } = g.deck.shift();
  // Only cards actually shown are considered played, including skipped cards.
  const history = room[historyKey(room)];
  if (history.length === 100) history.length = 0;
  history.push(i);
  g.phase = 'nominate';
  g.prompt = q;
  g.cat = cat;
  g.number++;
  // Keep the ballot stable if someone drops out. When most players are
  // reconnecting, include the full room so they can play on this question.
  const active = online(room);
  g.participants = (active.length >= 3 ? active : room.people).map(p => p.id);
  resetRound(g);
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
  const history = room[historyKey(room)] ??= [];
  room.g = {
    mode: 'who', number: 0, count: rounds, revealVotes: room.revealVotes === true,
    deck: makeDeck(prompts, history),
    totals: room.people.map(p => ({ id: p.id, received: categories.map(() => 0) }))
  };
  for (const p of room.people) p.score = 0;
  advance(room);
}

function startClock(g, phase, now) {
  g.phase = phase;
  g.deadline = now + durations[phase];
  g.heldMs = null;
}

function remaining(g, now) {
  const duration = durations[g.phase];
  if (!duration) return 0;
  return g.heldMs ?? Math.max(0, Math.min(duration, g.deadline - now));
}

function standings(g) {
  return g.candidates.map(target => {
    const voters = g.ballots.filter(v => v.target === target).map(v => v.id);
    return { id: target, total: voters.length, voters: g.revealVotes ? voters : null };
  }).sort((a, b) => b.total - a.total);
}

function assignDefense(g, results, leaders) {
  g.results = results;
  g.byLot = leaders.length > 1;
  g.defendant = g.byLot ? pick(leaders) : leaders[0];
  g.ballots = g.ballots.map(({ id }) => ({ id }));
}

// Saved games from before the runoff update already awarded any defense in
// progress. Preserve its clock and choose one speaker without counting twice.
export function migrateWho(room) {
  const g = room.g;
  if (g?.mode !== 'who' || g.candidates) return;
  resetRound(g);
  if (g.phase === 'defend') {
    const results = standings(g);
    assignDefense(g, results, winners(results).leaders);
  }
  if (g.phase === 'finished') g.eligible = [];
}

function tally(room, now) {
  const g = room.g;
  check(g.ballots.length, 'Сначала нужен хотя бы один голос.');
  const results = standings(g);
  const { leaders } = winners(results);
  if (g.phase === 'nominate' && leaders.length > 1) {
    const others = g.participants.filter(id => !leaders.includes(id));
    g.eligible = online(room).some(p => others.includes(p.id)) ? others : [...g.participants];
    g.candidates = leaders;
    g.results = results;
    g.ballots = [];
    g.phase = 'runoff';
    return;
  }

  // Only an actual defense earns award votes. Skipping the runoff voids
  // the entire question, and the second ballot never adds to the awards.
  const initial = g.phase === 'runoff' ? g.results : results;
  for (const row of initial) {
    g.totals.find(t => t.id === row.id).received[g.cat] += row.total;
  }
  assignDefense(g, results, leaders);
  startClock(g, 'defend', now);
}

function openVerdict(g, now) {
  g.eligible = g.participants.filter(id => id !== g.defendant);
  g.results = [];
  g.ballots = [];
  startClock(g, 'verdict', now);
}

function closeVerdict(room, now) {
  const g = room.g;
  const yes = g.ballots.filter(v => v.believe).length;
  const no = g.ballots.length - yes;
  const delta = (yes > no ? 2 : yes < no ? -1 : 0) * multiplier(g);
  room.people.find(p => p.id === g.defendant).score += delta;
  g.verdict = { yes, no, delta };
  g.ballots = [];
  g.eligible = [];
  startClock(g, 'outcome', now);
}

// Called both after a vote and when an eligible player disconnects.
export function presenceWho(room, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'who' || !['nominate', 'runoff', 'verdict'].includes(g.phase)) return false;
  const here = online(room).filter(p => g.eligible.includes(p.id));
  if (here.some(p => !g.ballots.some(v => v.id === p.id))) return false;
  if (g.phase === 'nominate' && (g.ballots.length < 2 || !here.length)) return false;
  if (g.phase === 'runoff' && !g.ballots.length) {
    // The last independent voter left. Let the tied players take part.
    if (g.eligible.length === g.participants.length) return false;
    g.eligible = [...g.participants];
    return true;
  }
  if (g.phase === 'verdict') closeVerdict(room, now);
  else tally(room, now);
  return true;
}

export function tickWho(room, now = Date.now()) {
  const g = room.g;
  if (g?.mode !== 'who' || !durations[g.phase] || g.heldMs !== null || now < g.deadline) return false;
  if (g.phase === 'defend') openVerdict(g, now);
  else if (g.phase === 'verdict') closeVerdict(room, now);
  else advance(room);
  return true;
}

export function actWho(room, id, m, now = Date.now()) {
  const g = room.g;
  check(g?.mode === 'who' && room.people.some(p => p.id === id && p.online) &&
    m && typeof m === 'object');
  const choosing = g.phase === 'nominate' || g.phase === 'runoff';
  if (m.type === 'nominate' || m.type === 'judgeWho') {
    const judging = m.type === 'judgeWho';
    check(judging ? g.phase === 'verdict' && now < g.deadline : choosing);
    check(g.participants.includes(id), 'Ты сможешь проголосовать со следующего вопроса.');
    check(g.eligible.includes(id), 'В этом голосовании участвуют другие игроки.');
    check(!g.ballots.some(v => v.id === id), 'Твой голос уже принят.');
    if (judging) {
      check(typeof m.believe === 'boolean', 'Выбери, веришь ли ты оправданию.');
      g.ballots.push({ id, believe: m.believe });
    } else {
      check(g.candidates.includes(m.id), 'Выбери участника этого раунда.');
      check(m.id !== id, 'За себя голосовать нельзя.');
      g.ballots.push({ id, target: m.id });
    }
    presenceWho(room, now);
    return;
  }
  check(id === room.host, 'Доступно только ведущему.');
  if (choosing) {
    if (m.type === 'tally') return tally(room, now);
    if (m.type === 'skipWho') return advance(room);
  }
  check(g.phase === 'defend' || g.phase === 'outcome');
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
    case 'nextWho': return g.phase === 'defend' ? openVerdict(g, now) : advance(room);
    case 'endWho':
      check(g.phase === 'outcome');
      return advance(room, true);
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
  const ballot = g.ballots.find(v => v.id === id);
  const mine = g.phase === 'verdict' && ballot ? (ballot.believe ? 'yes' : 'no') : ballot?.target ?? null;
  const leaders = g.phase === 'runoff' ? [...g.candidates] : g.defendant ? [g.defendant] : [];
  const awards = g.phase !== 'finished' ? [] : categories.map(cat => ({
    cat, ...winners(g.totals.map(t => ({ id: t.id, total: t.received[cat] })))
  }));
  return {
    mode: g.mode, phase: g.phase, number: g.number, count: g.count, multiplier: multiplier(g),
    prompt: g.prompt, cat: g.cat, revealVotes: g.revealVotes,
    participants: [...g.participants], voted: g.ballots.map(v => v.id),
    candidates: [...g.candidates], eligible: [...g.eligible], byLot: g.byLot,
    mine, results: structuredClone(g.results), leaders, awards,
    verdict: g.verdict && { ...g.verdict },
    clockMs: durations[g.phase] ?? 0, remainingMs: remaining(g, now), paused: g.heldMs !== null
  };
}
