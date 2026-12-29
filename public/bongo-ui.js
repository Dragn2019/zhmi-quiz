import {icon,ava,esc,button as btn,disabled} from './ui.js';

const packs={
  newyear:['Новый год','Ёлка, куранты и внезапные гости'],
  classic:['Классика','Знакомые ситуации с неожиданной концовкой'],
  chat:['Чат друзей','Переписка, встречи и неловкие голосовые'],
  absurd:['Абсурд','Мир, в котором возможно вообще всё'],
  mix:['Всё вперемешку','Задания из всех четырёх категорий']
};
const person=(r,id)=>r.people.find(p=>p.id===id);
const name=(r,id)=>id==='bot'?'Бонго':esc(person(r,id)?.name);
const num=n=>n.toLocaleString('ru-RU');
const rule=new Intl.PluralRules('ru');
const votes=n=>n+' '+({one:'голос',few:'голоса',many:'голосов'}[rule.select(n)]||'голосов');
const tag=s=>'<span class="tag">'+s+'</span>';
const note=s=>'<p class="note">'+s+'</p>';
const ranks=r=>r.g.players.map(id=>person(r,id)).sort((a,b)=>b.score-a.score);
const heading=['','Разминка','Импровизация','Три в ряд'];

export const bongoRules=`
  <h2>Бонгохлыст</h2>
  <p>Ведущий и друзья играют вместе. Нужно от 3 до 8 авторов. В комнате до 13 человек вместе с ведущим и зрителями. Зрители голосуют с телефона. Для общего экрана откройте приглашение на компьютере и выберите «Войти зрителем».</p>
  <h3>Два автора, один вопрос</h3>
  <p>В первых двух раундах у каждого по два задания. На каждое отвечает и кто-то из друзей. Соперник пока в секрете. На оба ответа даётся 90 секунд. Если шутка не идёт, возьми запасную за половину очков.</p>
  <h3>Чья шутка смешнее?</h3>
  <p>Выбери один из двух ответов за 20 секунд. В своей дуэли голосовать нельзя. Когда выбор сделан, покажем авторов и кто за кого голосовал. Раз за партию можно включить <b>«Бис»</b> перед голосованием и подарить автору ещё 150 очков.</p>
  <h3>Финал «Три в ряд»</h3>
  <p>За 105 секунд придумай три строки к одному заданию. Голосуют за всю тройку сразу. Если игроков нечётное число, одному из отстающих составит пару Бонго, наш виртуальный соперник.</p>
  <h3>Как считаем очки</h3>
  <p>В дуэли делим 1 000 очков пропорционально голосам. За единогласный выбор двух и более судей добавляем 200. Во втором раунде очки удваиваются, в финале утраиваются. «Бис» прибавляется после умножения.</p>
  <p>Если ответил только один автор, ему достанутся 500 очков, умноженные на номер раунда. За одинаковые шутки и дуэли без голосов очков нет. Побеждает тот, у кого больше очков за три раунда. Возможна ничья.</p>
  <p>Ведущий может удвоить время на ответы до игры, а во время партии — поставить таймер на паузу или закончить этап раньше.</p>`;

export function bongoSettings(r,host,online){
  const [title,description]=packs[r.bongoPack];
  if(!host)return `<div class="bongoInfo"><h3>${title}</h3>
    ${note(description+' · '+(r.bongoLong?'Двойное время на ответы':'Обычное время на ответы'))}
    ${note(person(r,r.me).spectator?'Ты в жюри. Выбирай самые смешные шутки.':'Ты в игре. Придумай шутки и голосуй за чужие ответы.')}</div>`;
  const list=Object.entries(packs).map(([id,[label]])=>btn('bongoPack:'+id,label+(id===r.bongoPack?icon('check'):''),
    'bongoPack','aria-pressed="'+(id===r.bongoPack)+'"')).join('');
  return `<fieldset class="bongoSets"><legend>Категория</legend><div>${list}</div>${note(description)}</fieldset>
    <div class="slots bongoSlots"><label>Игроков<select id="capacity" aria-label="Игроков вместе с ведущим">${[3,4,5,6,7,8].map(n=>`<option value="${n-1}" ${n===r.limit+1?'selected':''}>${n}</option>`).join('')}</select></label>
    <label>Время на ответы<select id="bongoPace"><option value="normal">Обычное</option><option value="long" ${r.bongoLong?'selected':''}>Вдвое больше</option></select></label></div>
    ${note((online===0?'Ждём ещё двоих. ':online===1?'Ждём ещё одного игрока. ':'')+'Ведущий тоже играет. Зрители голосуют и не занимают места игроков.')}`;
}

function timer(g){
  return `<div class="whoClock${g.paused?' stopped':''}"><b id="seconds">${Math.ceil(g.remainingMs/1000)}</b><small>${g.paused?'пауза':'сек'}</small></div>`;
}

function scores(r,over=false){
  const players=ranks(r);
  const watching=r.people.filter(p=>p.online && !r.g.players.includes(p.id));
  const rows=players.map(p=>`<div class="person${p.score===players[0].score && (over||p.score)?' lead':''}${p.online?'':' offline'}">
    <small>${1+players.findIndex(x=>x.score===p.score)}</small>${ava(p.avatar)}
    <div class="pname">${name(r,p.id)}${p.id===r.me?' <small>(ты)</small>':''}${p.online?'':'<small class="away">Нет связи</small>'}</div>
    <b class="pts">${num(p.score)}</b></div>`).join('');
  return `<div class="bongoStandings"><div class="roster">${rows}</div>
    ${watching.length?note('Зрители · '+watching.map(p=>name(r,p.id)).join(', ')):''}</div>`;
}

function progress(g){
  if(g.phase==='writeBongo'){
    return `<div class="between"><b>Ответили</b><b>${g.ready.length} из ${g.players.length}</b></div>
      <div class="meter"><div style="width:${100*g.ready.length/g.players.length}%"></div></div>`;
  }
  if(g.phase==='voteBongo')return `<div class="between"><b>Проголосовали</b><b>${g.voted} из ${g.total}</b></div>
    <div class="meter"><div style="width:${100*g.voted/(g.total||1)}%"></div></div>`;
  return '';
}

function writing(r){
  const g=r.g, final=g.round===3;
  const task=g.tasks.find(t=>!t.lines);
  if(!task){
    const spectator=!g.players.includes(r.me);
    return `<div class="bongoWait"><img src="/bongo.svg" alt="">
      <h2>${spectator?'Авторы пишут шутки':'Готово!'}</h2>
      ${note(spectator?'Скоро тебе предстоит выбрать самую смешную.':'Твои ответы у нас. Дальше — голосование.')}</div>`;
  }
  const i=g.tasks.indexOf(task);
  const inputs=final?[1,2,3].map(n=>`<label class="bongoLine"><b>${n}</b>
    <input required name="line" aria-label="Строка ${n}" maxlength="60" placeholder="${n===3?'Чем всё закончится?':'Строка '+n}" autocomplete="off"></label>`).join(''):
    `<div class="wordbox"><textarea id="bongoText" name="line" rows="3" maxlength="100" required aria-label="Твой ответ" placeholder="Напиши свою шутку…" autocomplete="off"></textarea><output id="bongoLetters">0 / 100</output></div>`;
  return `<div class="bongoTask"><div>${tag(final?'Финал · ×3':'Задание '+(i+1)+' из 2')}
    <h2>${esc(task.prompt)}</h2></div><img src="/bongo.svg" alt=""></div>
    <form id="bongoReply" data-task="${task.id}">
      <fieldset ${disabled(g.paused)}><legend>${final?'Три строки, одна шутка':'Твой ответ'}</legend>
        ${inputs}
        <div class="bongoSend">
          <button type="submit" class="primary">${final?'Отправить тройку':'Отправить ответ'} ${icon('arrow')}</button>
          ${final?'':btn('askSpare:'+task.id,'Запасная шутка · ½ очков','plain')}
        </div>
      </fieldset>
    </form>`;
}

function attribution(r,o){
  const bot=o.author==='bot';
  const face=bot?'<img class="botFace" src="/bongo.svg" alt="">':ava(person(r,o.author).avatar);
  const supporters=o.voters.map(id=>`<span>${name(r,id)}${o.bis.includes(id)?' <b>Бис!</b>':''}</span>`).join('');
  return `<div class="bongoCredits"><div class="row">${face}<strong>${name(r,o.author)}</strong>
    ${bot?'':'<b class="gain">+'+num(o.points)+'</b>'}</div>
    ${note(votes(o.voters.length)+(o.backup?' · Запасная шутка':''))}
    <div class="bongoFans">${supporters}</div></div>`;
}
const outcomes={
  same:'Мыслите одинаково! По нулям.',
  miss:'Один ответ успел в срок',
  empty:'Тишина с обеих сторон',
  sweep:'Единогласно!',
  tie:'Голоса поровну',
  win:'Вот кто это написал!',
  none:'Никто не проголосовал'
};

function duel(r){
  const g=r.g, reveal=g.phase==='revealBongo';
  const cards=g.options.map((o,i)=>{
    const selected=g.mine===i;
    const label=selected?icon('check')+'Твой выбор':i?'Б':'А';
    const body=`<span class="bongoLetter">${label}</span>
      <span class="bongoJoke">${o.lines.map((s,n)=>`<span>${g.round===3?'<small>'+(n+1)+'</small>':''}${esc(s)}</span>`).join('')||'Нет ответа'}</span>`;
    const cls='bongoChoice'+(selected?' picked':'')+(reveal&&o.voters.length>g.voted/2?' best':'');
    const card=g.canVote?btn('pickBongo:'+i,body,cls):`<div class="${cls}">${body}</div>`;
    return `<div class="bongoSide">${card}${reveal?attribution(r,o):''}</div>`;
  }).join('');
  const hint=reveal?outcomes[g.reason]:g.paused?'Пауза':g.canVote?(g.round===3?'Выбери тройку целиком':'Какая шутка смешнее?'):
    g.mine!==null?'Голос принят!':'Твоя дуэль. Решают остальные.';
  return `<div class="bongoDuelHead">${tag('Дуэль '+g.number+' из '+g.count)}
    <h2>${esc(g.prompt)}</h2></div>
    <div class="bongoHint" aria-live="polite">${hint}</div>
    <div class="bongoPair${g.round===3?' triple':''}">${cards}</div>
    ${g.canVote && g.bisAvailable?`<label class="bongoBis"><input type="checkbox" id="bis">
      <span><b>Бис! +150</b> к моему голосу <small>Один раз за игру</small></span></label>`:''}`;
}

function board(r,host){
  const g=r.g, over=g.phase==='finished', list=ranks(r);
  const best=list.filter(p=>p.score===list[0].score);
  const winners=best.map(p=>name(r,p.id)).join(', ');
  return `<section class="card bongoBoard">
    <div class="bongoWin">${over?icon('cup'):timer(g)}
      <div>${tag(over?'Итоги игры':'После раунда '+g.round)}
      <h2>${over?(best.length===1?'Победитель':'Ничья'):'Таблица очков'}</h2></div></div>
    ${over?'<h3 class="bongoChamps">'+winners+'</h3>':note('Дальше · '+heading[g.round+1]+' · Очки ×'+(g.round+1))}
    ${scores(r,true)}
    ${over?(host?btn('restart','Сыграть ещё раз '+icon('arrow'),'primary large'):note('Ведущий может начать ещё одну партию.')):''}
  </section>`;
}
function controls(g){
  const next={writeBongo:'Закончить приём ответов',voteBongo:'Закрыть голосование',
    revealBongo:g.number<g.count?'Следующая дуэль':'Показать счёт',boardBongo:'Начать раунд'};
  return `<div class="bongoTools">
    ${btn('pauseBongo',g.paused?'Продолжить':'Пауза','tool')}
    ${btn(['writeBongo','voteBongo'].includes(g.phase)?'askNextBongo':'nextBongo',next[g.phase]+icon('arrow'),'tool',disabled(g.paused))}</div>`;
}

export function renderBongo(r){
  const g=r.g, host=r.host===r.me, over=g.phase==='finished';
  const showBoard=over||g.phase==='boardBongo', writingNow=g.phase==='writeBongo';
  const left=`<div class="bongoTitle"><h2>Бонго<span>хлыст</span></h2>
    ${note(packs[r.bongoPack][0]+' · '+(g.players.includes(r.me)?'Ты в игре':'Ты в жюри'))}</div>`;
  const tools=btn('qr',icon('link')+r.code.slice(0,3)+' '+r.code.slice(3),'tool','aria-label="Пригласить в комнату '+r.code+'"')+
    (host?btn('askLobby',icon('undo')+'В комнату','tool'):'');
  return `<div class="bongoGame round${g.round}">
    <div class="gameTop between">${left}<div class="row">${tools}</div></div>
    ${g.paused?'<p class="message">Игра на паузе</p>':''}
    ${showBoard?board(r,host):`<div class="playarea">
      <section class="card bongoStage">
        <div class="bongoRound"><div>${tag('Раунд '+g.round+' / 3')}${tag('Очки ×'+g.round)}
          <h3>${heading[g.round]}</h3></div>${timer(g)}</div>
        ${writingNow?writing(r):duel(r)}
        <div class="bongoProgress" role="status">${progress(g)}</div>
      </section>
      <aside class="card scores"><h3>${icon('cup')}Счёт</h3>${scores(r)}</aside></div>`}
    ${host&&!over?controls(g):''}
  </div>`;
}

// Keep the mobile keyboard open, and don't replace a ballot under a finger.
export function refreshBongo(r,previous){
  const g=r.g;
  if(!previous || g.phase!==previous.phase || g.paused!==previous.paused)return false;
  if(g.phase==='writeBongo'){
    if(g.tasks.find(t=>!t.lines)?.id!==previous.tasks.find(t=>!t.lines)?.id)return false;
  }else if(g.phase!=='voteBongo'||g.mine!==previous.mine||g.canVote!==previous.canVote)return false;
  document.querySelector('.bongoProgress').innerHTML=progress(g);
  document.querySelector('.bongoStandings').outerHTML=scores(r);
  return true;
}
