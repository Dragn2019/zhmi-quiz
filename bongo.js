import { randomBytes, randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';

const packs = JSON.parse(readFileSync(new URL('./bongo.json', import.meta.url), 'utf8'));
const cues = duel => duel.cues ? [...duel.cues] : ['Строка 1', 'Строка 2', 'Строка 3'];
const person = (r, id) => r.people.find(p => p.id === id);
const current = g => g.duels[g.number - 1];
const normalized = text => text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е');
const owns = (duel, id) => duel.options.some(o => o.author === id);
const ready = g => g.players.filter(id => g.duels.every(d =>
  d.options.every(o => o.author !== id || o.lines !== null)));

function check(ok, message = 'Это действие сейчас недоступно.') {
  if (!ok) throw new Error(message);
}

function shuffle(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// One cycle per difficulty. All cards in the previous edition were replaced,
// so its indices no longer refer to the same prompts.
function draw(r, level, count) {
  if (packs.night && Object.keys(r.bongoHistory ?? {}).some(key => key.startsWith('newyear/'))) {
    r.bongoHistory = {};
  }
  const history = r.bongoHistory ??= {};
  const pools = Object.keys(packs).map(name => ({
    cards: packs[name][level], seen: history[name + '/' + level] ??= [], hand: []
  }));
  const deck = [];
  while (deck.length < count) {
    let available = pools.filter(p => p.seen.length < p.cards.length);
    if (!available.length) {
      for (const pool of pools) pool.seen.length = 0;
      available = pools;
    }
    // Take one card per source before taking a second, so the first three
    // duels include at most one adult prompt. Do not reshuffle afterwards:
    // the last unseen cards must precede any cards from a new cycle.
    const pool = shuffle(available).sort((a, b) =>
      a.hand.length - b.hand.length || a.seen.length - b.seen.length)[0];
    const choices = pool.cards.map((_, i) => i).filter(i => !pool.seen.includes(i) && !pool.hand.includes(i));
    const i = choices[randomInt(choices.length)];
    pool.seen.push(i);
    pool.hand.push(i);
    deck.push(pool.cards[i]);
  }
  return deck;
}

function pairs(r) {
  const ids = shuffle(r.g.players);
  if (r.g.round !== 3) return shuffle(ids.map((id, i) => [id, ids[(i + 1) % ids.length]]));
  // The initial shuffle breaks score ties. Freeze every match-up before
  // the first final duel so points won in it cannot change the later pairs.
  ids.sort((a, b) => person(r, a).score - person(r, b).score);
  const result = [];
  if (ids.length % 2) result.push([ids.shift(), 'bot']);
  while (ids.length) result.push(ids.splice(0, 2));
  return result;
}

function phase(g, name, now, clockMs = 0) {
  g.phase = name;
  g.clockMs = clockMs;
  g.deadline = clockMs ? now + clockMs : null;
  g.heldMs = null;
}

function round(r, now) {
  const g = r.g;
  g.round++;
  g.number = 1;
  const matches = pairs(r);
  const deck = draw(r, ['easy', 'medium', 'final'][g.round - 1], matches.length);
  g.count = matches.length;
  g.duels = matches.map((pair, i) => {
    const [prompt, first, second, third, labels] = deck[i];
    const spares = g.round < 3 ? shuffle([first, second]) : [];
    const options = shuffle(pair).map((author, j) => ({
      author, taskId: randomBytes(8).toString('hex'), spare: spares[j] ?? null,
      lines: author === 'bot' ? [first, second, third] : null, backup: false
    }));
    return { prompt, cues: labels, options, votes: [] };
  });
  phase(g, 'writeBongo', now, (g.round === 3 ? 105_000 : 90_000) * (r.bongoLong ? 2 : 1));
}

export function startBongo(r, now = Date.now()) {
  check(!r.g, 'Игра уже началась.');
  const players = r.people.filter(p => p.online && !p.spectator).map(p => p.id);
  check(players.includes(r.host) && players.length >= 3 && players.length <= 8,
    'Нужно от 3 до 8 игроков вместе с ведущим.');
  r.g = { mode: 'bongo', round: 0, players, bisUsed: [] };
  for (const p of r.people) p.score = 0;
  round(r, now);
}

// A disconnected voter's ballot still counts. Spectators who arrive during
// voting can participate right away, without taking a seat in the lineup.
function total(r, duel) {
  const cast = new Set(duel.votes.map(v => v.id));
  return r.people.filter(p => !owns(duel, p.id) && (p.online || cast.has(p.id))).length;
}

function reveal(r, now, reason) {
  const g = r.g, duel = current(g);
  const votes = duel.votes.length;
  const left = duel.votes.filter(v => v.index === 0).length;
  if (!reason) {
    if (!votes) reason = 'none';
    else if (left * 2 === votes) reason = 'tie';
    else if (votes >= 2 && (!left || left === votes)) reason = 'sweep';
    else reason = 'win';
  }
  duel.reason = reason;
  duel.total = total(r, duel);
  duel.options.forEach((option, i) => {
    const picks = duel.votes.filter(v => v.index === i);
    const bis = picks.filter(v => v.bis).length;
    let base = reason === 'miss' && option.lines ? 500 : 0;
    if (votes) base = 1000 * picks.length / votes;
    if (reason === 'sweep' && picks.length) base += 200;
    option.points = Math.round((base * g.round + 150 * bis) / (option.backup ? 2 : 1));
    if (option.author !== 'bot') person(r, option.author).score += option.points;
  });
  phase(g, 'revealBongo', now, 8_000);
}

function introduce(g, now) {
  const readingMs = Math.ceil(current(g).prompt.length / 2) * 100;
  phase(g, 'promptBongo', now, Math.min(5_000, Math.max(2_800, readingMs)));
}

function preview(r, now) {
  const [a, b] = current(r.g).options.map(o => o.lines);
  if (!a || !b) return reveal(r, now, a || b ? 'miss' : 'empty');
  if (a.every((line, i) => normalized(line) === normalized(b[i]))) return reveal(r, now, 'same');
  phase(r.g, 'previewBongo', now, r.g.round === 3 ? 3_500 : 1_800);
}

function next(r, now) {
  const g = r.g;
  switch (g.phase) {
    case 'writeBongo': return introduce(g, now);
    case 'promptBongo': return preview(r, now);
    case 'previewBongo': return phase(g, 'secondBongo', now, g.clockMs);
    case 'secondBongo': return phase(g, 'voteBongo', now, 20_000);
    case 'voteBongo': return reveal(r, now);
    case 'revealBongo':
      if (g.number < g.count) {
        g.number++;
        return introduce(g, now);
      }
      g.duels = [];
      return g.round === 3 ? phase(g, 'finished', now) : phase(g, 'boardBongo', now, 4_500);
    case 'boardBongo': return round(r, now);
    default: throw new Error('Партия уже закончилась.');
  }
}

export function tickBongo(r, now = Date.now()) {
  const g = r.g;
  if (g?.mode !== 'bongo' || g.deadline === null) return false;
  if (now < g.deadline) {
    // The last undecided voter might have left after the last ballot.
    // If nobody voted, keep the full window open for reconnects.
    if (g.phase !== 'voteBongo') return false;
    const duel = current(g);
    if (!duel.votes.length || duel.votes.length !== total(r, duel)) return false;
  }
  next(r, now);
  return true;
}

function cleanLine(text, limit) {
  check(typeof text === 'string', 'Нужен текст ответа.');
  const line = text.replace(/\s+/gu, ' ').replace(/[\p{C}]/gu, '').trim();
  check(line && line.length <= limit, 'В каждой строке нужно от 1 до ' + limit + ' символов.');
  return line;
}

function answer(r, id, m, now) {
  const g = r.g;
  check(g.phase === 'writeBongo');
  const task = g.duels.flatMap(d => d.options).find(o => o.author === id && o.taskId === m.id);
  check(task && !task.lines, 'Проверь задание. Возможно, ответ уже принят.');
  check(m.backup === undefined || typeof m.backup === 'boolean');
  if (m.backup) {
    check(g.round < 3 && m.lines === undefined, 'Запасной ответ доступен только в первых двух раундах.');
    task.lines = [task.spare];
    task.backup = true;
  } else {
    const final = g.round === 3;
    check(Array.isArray(m.lines) && m.lines.length === (final ? 3 : 1), final ? 'Заполни все три строки.' : 'Напиши ответ.');
    task.lines = m.lines.map(line => cleanLine(line, final ? 60 : 100));
  }
  if (ready(g).length === g.players.length) introduce(g, now);
}

function vote(r, id, m, now) {
  const g = r.g;
  check(g.phase === 'voteBongo');
  const duel = current(g);
  check(!owns(duel, id), 'В своей дуэли нельзя голосовать.');
  check(!duel.votes.some(v => v.id === id), 'Голос уже принят.');
  check(m.index === 0 || m.index === 1, 'Выбери один из двух ответов.');
  check(m.bis === undefined || typeof m.bis === 'boolean');
  if (m.bis) {
    check(!g.bisUsed.includes(id), '«Бис» можно дать только раз за игру.');
    g.bisUsed.push(id);
  }
  duel.votes.push({ id, index: m.index, bis: !!m.bis });
  if (duel.votes.length === total(r, duel)) reveal(r, now);
}

function remaining(g, now) {
  if (!g.clockMs) return 0;
  return g.heldMs ?? Math.max(0, Math.min(g.clockMs, g.deadline - now));
}

export function actBongo(r, id, m, now = Date.now()) {
  const g = r.g;
  check(g?.mode === 'bongo' && g.phase !== 'finished' && person(r, id)?.online && typeof m?.type === 'string');
  check(g.deadline === null || now < g.deadline, 'Время вышло.');
  if (m.type === 'pauseBongo') {
    check(id === r.host);
    if (g.heldMs === null) {
      g.heldMs = remaining(g, now);
      g.deadline = null;
    } else {
      g.deadline = now + g.heldMs;
      g.heldMs = null;
    }
    return;
  }
  check(g.heldMs === null, 'Игра на паузе.');
  switch (m.type) {
    case 'answerBongo': return answer(r, id, m, now);
    case 'pickBongo': return vote(r, id, m, now);
    case 'nextBongo':
      check(id === r.host);
      return next(r, now);
    default: throw new Error('Неизвестное действие.');
  }
}

export function viewBongo(r, id, now = Date.now()) {
  const g = r.g;
  if (g?.mode !== 'bongo') return null;
  const view = {
    mode: g.mode, phase: g.phase, round: g.round, players: [...g.players], number: g.number, count: g.count,
    clockMs: g.clockMs, remainingMs: remaining(g, now), paused: g.heldMs !== null,
    bisAvailable: !g.bisUsed.includes(id)
  };
  if (g.phase === 'writeBongo') {
    view.ready = ready(g);
    view.tasks = [];
    for (const duel of g.duels) {
      const o = duel.options.find(o => o.author === id);
      if (!o) continue;
      const task = { id: o.taskId, prompt: duel.prompt, lines: o.lines && [...o.lines], backup: o.backup };
      if (g.round === 3) task.cues = cues(duel);
      view.tasks.push(task);
    }
  }
  if (['promptBongo', 'previewBongo', 'secondBongo', 'voteBongo', 'revealBongo'].includes(g.phase)) {
    const duel = current(g), revealed = g.phase === 'revealBongo';
    view.prompt = duel.prompt;
    if (g.round === 3) view.cues = cues(duel);
    if (g.phase === 'promptBongo') return view;
    if (g.phase === 'previewBongo' || g.phase === 'secondBongo') {
      const shown = g.phase === 'previewBongo' ? 1 : 2;
      view.options = duel.options.slice(0, shown).map(o => ({ lines: [...o.lines] }));
      return view;
    }
    view.mine = duel.votes.find(v => v.id === id)?.index ?? null;
    view.canVote = !revealed && !view.paused && view.mine === null && !owns(duel, id) && !!person(r, id)?.online;
    view.voted = duel.votes.length;
    // An extra eligible voter identifies the bot's opponent. A changing
    // denominator can also reveal whether a player who left was an author.
    const hideTotal = (g.round === 3 && g.players.length % 2 === 1) ||
      r.people.some(p => !p.online && g.players.includes(p.id));
    view.total = revealed ? duel.total : hideTotal ? null : total(r, duel);
    if (revealed) view.reason = duel.reason;
    view.options = duel.options.map((o, i) => {
      const lines = o.lines ? [...o.lines] : [];
      if (!revealed) return { lines };
      const votes = duel.votes.filter(v => v.index === i);
      return {
        lines, author: o.author, backup: o.backup, points: o.points,
        voters: votes.map(v => v.id), bis: votes.filter(v => v.bis).map(v => v.id)
      };
    });
  }
  return view;
}
