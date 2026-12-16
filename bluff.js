import { randomBytes, randomInt } from 'node:crypto';

const sizes = [5, 10, 15, 25, 50];
const guests = room => room.people.filter(p => p.id !== room.host);
const onlineCount = room => guests(room).filter(p => p.online).length;

function check(condition, message = 'Это действие сейчас недоступно.') {
  if (!condition) throw new Error(message);
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

// Draw the rest of the current cycle before drawing from previously seen cards.
// Keep upcoming indices private. Only mark an index used when the card appears.
function deck(room, count, prompts) {
  const all = Array.from(prompts.keys());
  const used = new Set(room.bluffUsed || []);
  const fresh = shuffle(all.filter(i => !used.has(i)));
  const old = shuffle(all.filter(i => used.has(i)));
  return fresh.concat(old).slice(0, count).map(i => ({ i, text: prompts[i] }));
}

function clearAnswers(g) {
  g.lines = [];
  g.options = [];
  g.eligible = [];
  g.votes = [];
  g.gains = {};
}

function advance(room) {
  const g = room.g;
  if (g.number === g.count) {
    // When skipping the final question, don't accidentally reveal unfinished work.
    if (g.phase !== 'reveal') clearAnswers(g);
    g.phase = 'finished';
    return;
  }
  const { i, text } = g.deck.shift();
  if (room.bluffUsed.length === g.deckSize) room.bluffUsed = [];
  room.bluffUsed.push(i);
  g.number++;
  g.prompt = text;
  g.phase = 'compose';
  clearAnswers(g);
}

export function startBluff(room, count, prompts) {
  check(!room.g, 'Игра уже началась.');
  check(sizes.includes(count), 'Выберите длину игры.');
  check(Array.isArray(prompts) && prompts.length === 50 &&
    prompts.every(s => typeof s === 'string' && s.trim()) &&
    new Set(prompts.map(s => s.trim())).size === prompts.length,
    'Для игры нужны 50 разных ситуаций.');
  check(onlineCount(room) >= 2, 'Нужны ведущий и хотя бы два игрока на связи.');
  room.bluffUsed ??= [];
  room.g = {
    mode: 'bluff', number: 0, count,
    deck: deck(room, count, prompts), deckSize: prompts.length,
    summary: guests(room).map(p => ({ id: p.id, hits: 0, fools: 0 }))
  };
  for (const p of room.people) p.score = 0;
  advance(room);
}

function cleanLine(raw) {
  const hint = 'Напишите ответ от 1 до 180 символов.';
  check(typeof raw === 'string' && raw.length <= 180 && raw.isWellFormed(), hint);
  const text = raw.replace(/[\p{Bidi_Control}\u200B\uFEFF]/gu, '')
    .replace(/\s+/gu, ' ').replace(/\p{Cc}/gu, '').trim();
  check(text.replace(/[\s\p{Default_Ignorable_Code_Point}]/gu, ''), hint);
  return text;
}

// The original spelling stays on the card. Only the comparison key is folded.
function comparable(text) {
  const folded = text.normalize('NFKC').toLowerCase().replaceAll('ё', 'е')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '');
  return folded.replace(/[\s.,;:!?«»“”"…]+/gu, ' ').trim() || folded;
}

function ballot(room) {
  const g = room.g;
  check(g.lines.some(line => line.id === room.host), 'Сначала отправь свой настоящий ответ.');
  check(g.lines.length >= 3 || (g.lines.length === 2 && onlineCount(room) >= 2),
    'Дождись ответов игроков или пропусти эту ситуацию.');
  const grouped = new Map();
  for (const { id, text } of g.lines) {
    const group = comparable(text);
    if (!grouped.has(group)) {
      grouped.set(group, {
        key: randomBytes(12).toString('hex'), text, authors: [], real: false
      });
    }
    const option = grouped.get(group);
    option.authors.push(id);
    if (id === room.host) {
      option.text = text;
      option.real = true;
    }
  }
  g.options = shuffle([...grouped.values()]);
  const truth = g.options.find(o => o.real);
  g.eligible = guests(room).map(p => p.id).filter(id => !truth.authors.includes(id));
  g.phase = 'vote';
}

// Scores remain unchanged until the host closes voting. A matching author
// receives one correct-guess bonus instead of a vote. Coauthors share credit.
function reveal(room) {
  const g = room.g;
  const truth = g.options.find(o => o.real);
  for (const stat of g.summary) {
    const { id } = stat;
    const hit = truth.authors.includes(id) || g.votes.some(v => v.id === id && v.key === truth.key);
    const fake = g.options.find(o => !o.real && o.authors.includes(id));
    const fooled = fake ? g.votes.filter(v => v.key === fake.key).length : 0;
    stat.hits += Number(hit);
    stat.fools += fooled;
    g.gains[id] = 2 * Number(hit) + fooled;
    room.people.find(p => p.id === id).score += g.gains[id];
  }
  g.phase = 'reveal';
}

export function actBluff(room, id, m) {
  const g = room.g;
  check(g?.mode === 'bluff' && room.people.some(p => p.id === id && p.online) &&
    m && typeof m === 'object');
  const phase = expected => check(g.phase === expected);
  const hostOnly = () => check(id === room.host, 'Доступно только ведущему.');
  switch (m.type) {
    case 'line':
      phase('compose');
      check(!g.lines.some(l => l.id === id), 'Ответ уже принят.');
      g.lines.push({ id, text: cleanLine(m.text) });
      return;
    case 'ballot':
      hostOnly();
      phase('compose');
      return ballot(room);
    case 'guess': {
      phase('vote');
      check(g.eligible.includes(id), 'Тебе не нужно голосовать.');
      check(!g.votes.some(v => v.id === id), 'Голос уже принят.');
      const option = g.options.find(o => o.key === m.key);
      check(option, 'Такого варианта нет.');
      check(!option.authors.includes(id), 'Нельзя голосовать за свой вариант.');
      g.votes.push({ id, key: option.key });
      return;
    }
    case 'show':
      hostOnly();
      phase('vote');
      return reveal(room);
    case 'another':
      hostOnly();
      phase('reveal');
      return advance(room);
    case 'endBluff':
      hostOnly();
      phase('reveal');
      g.phase = 'finished';
      return;
    case 'skip':
      hostOnly();
      check(g.phase === 'compose' || g.phase === 'vote');
      return advance(room);
    default:
      throw new Error('Неизвестное действие.');
  }
}

// Never serialize room.g directly. In particular, keep the order of ballots
// independent of the order of voters, and hide who matched the host until reveal.
export function viewBluff(room, id) {
  const g = room.g;
  if (g?.mode !== 'bluff') return null;
  const publicResult = g.phase === 'reveal' || g.phase === 'finished';
  const exposeEligible = publicResult || id === room.host;
  return {
    mode: g.mode, phase: g.phase, number: g.number, count: g.count, prompt: g.prompt,
    written: g.lines.map(l => l.id),
    mine: g.lines.find(l => l.id === id)?.text ?? null,
    options: g.options.map(o => ({
      key: o.key, text: o.text, own: o.authors.includes(id),
      authors: publicResult ? [...o.authors] : null,
      voters: publicResult ? g.votes.filter(v => v.key === o.key).map(v => v.id) : null,
      real: publicResult ? o.real : null
    })),
    voted: g.votes.map(v => v.id),
    eligible: g.eligible.filter(player => exposeEligible || player === id),
    totalEligible: g.eligible.length,
    myVote: g.votes.find(v => v.id === id)?.key ?? null,
    gains: publicResult ? { ...g.gains } : {},
    summary: publicResult ? g.summary.map(s => ({ ...s })) : []
  };
}
