import {icon,ava,esc,button as btn,disabled} from './ui.js';

const person=(r,id)=>r.people.find(p=>p.id===id);
const name=(r,id)=>id==='bot'?'Бонго':esc(person(r,id)?.name);
const num=n=>n.toLocaleString('ru-RU');
const rule=new Intl.PluralRules('ru');
const votes=n=>n+' '+({one:'голос',few:'голоса',many:'голосов'}[rule.select(n)]||'голосов');
const tag=s=>'<span class="tag">'+s+'</span>';
const note=s=>'<p class="note">'+s+'</p>';
const ranks=r=>r.g.players.map(id=>person(r,id)).sort((a,b)=>b.score-a.score);
const heading=['','Разминка','Импровизация','Три удара'];

export const bongoRules=`
  <h2>Бонгохлыст</h2>
  <p><b>18+</b> Ведущий и друзья играют вместе. Иногда попадаются задания для взрослых. Нужно от 3 до 8 авторов. В комнате до 13 человек вместе с ведущим и зрителями. Зрители голосуют с телефона. Для общего экрана откройте приглашение на компьютере и выберите «Войти зрителем».</p>
  <h3>Два автора, один вопрос</h3>
  <p>В первых двух раундах у каждого по два задания. На каждое отвечает и кто-то из друзей. Соперник пока в секрете. На оба ответа даётся 90 секунд. Если шутка не идёт, возьми запасную за половину очков.</p>
  <h3>Чья шутка смешнее?</h3>
  <p>Сначала на экране появится вопрос, затем по очереди две шутки. После второго ответа у тебя будет 20 секунд на выбор. В своей дуэли голосовать нельзя. Когда выбор сделан, покажем авторов и кто за кого голосовал. Раз за партию можно включить <b>«Бис»</b> перед голосованием и подарить автору ещё 150 очков.</p>
  <h3>Финал «Три удара»</h3>
  <p>Одна дуэль на каждого. Соперники получают одну и ту же сцену. За 105 секунд придумай три короткие реплики по подсказкам. Голосуют за всю сцену сразу. Если игроков нечётное число, с замыкающим играет Бонго. Последними выступят два лидера.</p>
  <h3>Как считаем очки</h3>
  <p>В дуэли делим 1 000 очков пропорционально голосам. За единогласный выбор двух и более судей добавляем 200. Во втором раунде очки удваиваются, в финале утраиваются. «Бис» прибавляется после умножения.</p>
  <p>Если ответил только один автор, ему достанутся 500 очков, умноженные на номер раунда. За одинаковые шутки и дуэли без голосов очков нет. Побеждает тот, у кого больше очков за три раунда. Общую таблицу покажем только в конце игры. Возможна ничья.</p>
  <p>Ведущий может удвоить время на ответы до игры, а во время партии — поставить таймер на паузу или закончить этап раньше.</p>`;

export function bongoSettings(r,host,online){
  if(!host)return `<div class="bongoInfo">
    ${note(person(r,r.me).spectator?'18+ · Ты в жюри. Выбирай самые смешные шутки.':'18+ · Пиши шутки и голосуй за чужие ответы. Соперника узнаешь после голосования.')}</div>`;
  return `<div class="slots bongoSlots"><label>Игроков<select id="capacity" aria-label="Игроков вместе с ведущим">${[3,4,5,6,7,8].map(n=>`<option value="${n-1}" ${n===r.limit+1?'selected':''}>${n}</option>`).join('')}</select></label>
    <label>Время на ответы<select id="bongoPace"><option value="normal">Обычное</option><option value="long" ${r.bongoLong?'selected':''}>Вдвое больше</option></select></label></div>
    ${note((online===0?'Ждём ещё двоих. ':online===1?'Ждём ещё одного игрока. ':'')+'У каждого по два задания. Среди них есть шутки для взрослых (18+).')}`;
}

function timer(g){
  return `<div class="whoClock${g.paused?' stopped':''}"><b id="seconds">${Math.ceil(g.remainingMs/1000)}</b><small>${g.paused?'пауза':'сек'}</small></div>`;
}

function scores(r){
  const players=ranks(r);
  const watching=r.people.filter(p=>p.online && !r.g.players.includes(p.id));
  const rows=players.map(p=>`<div class="person${p.score===players[0].score?' lead':''}${p.online?'':' offline'}">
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
  if(g.phase==='voteBongo' && g.total===null)return `<b>Принято голосов · ${g.voted}</b>`;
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
  const inputs=final?task.cues.map((cue,n)=>`<label class="bongoLine">
    <span><b>${n+1}</b>${esc(cue)}</span>
    <input required name="line" maxlength="60" placeholder="${n===2?'Добей одной фразой…':'Твоя реплика…'}" autocomplete="off"></label>`).join(''):
    `<div class="wordbox"><textarea id="bongoText" name="line" rows="3" maxlength="100" required aria-label="Твой ответ" placeholder="Напиши свою шутку…" autocomplete="off"></textarea><output id="bongoLetters">0 / 100</output></div>`;
  return `<div class="bongoTask"><div>${tag(final?'Один на один':'Задание '+(i+1)+' из 2')}
    <h2>${words(task.prompt)}</h2></div><img src="/bongo.svg" alt=""></div>
    <form id="bongoReply" data-task="${task.id}">
      <fieldset ${disabled(g.paused)}><legend>${final?'Три реплики, одна история':'Твой ответ'}</legend>
        ${inputs}
        <div class="bongoSend">
          <button type="submit" class="primary">${final?'Отправить сцену':'Отправить ответ'} ${icon('arrow')}</button>
          ${final?'':btn('askSpare:'+task.id,'Запасная шутка · ½ очков','plain')}
        </div>
      </fieldset>
    </form>`;
}

// Word-sized pieces wrap naturally and give screen readers one whole question.
function words(text){
  const parts=text.split(/\s+/);
  const step=Math.min(68,840/parts.length);
  return `<span class="bongoScript" aria-label="${esc(text)}" role="group">${parts.map((word,i)=>
    `<span aria-hidden="true" style="--delay:${Math.round(i*step)}ms">${esc(word)}</span>`).join(' ')}</span>`;
}

function attribution(r,o){
  const bot=o.author==='bot';
  const face=bot?'<img class="botFace" src="/bongo.svg" alt="">':ava(person(r,o.author).avatar);
  const supporters=o.voters.map((id,i)=>`<span class="fan" style="--n:${i}">${ava(person(r,id).avatar)}${name(r,id)}${o.bis.includes(id)?' <b>Бис!</b>':''}</span>`).join('');
  return `<div class="bongoCredits">
    <div class="bongoAuthor">${face}<strong>${name(r,o.author)}</strong>
      ${bot?'':'<b class="gain">+'+num(o.points)+'</b>'}</div>
    <p>${votes(o.voters.length)}${o.backup?' · Запасная шутка':''}</p>
    <div class="bongoFans">${supporters}</div></div>`;
}
const outcomes={
  same:'Мыслите одинаково! По нулям.',
  miss:'Успел только один автор',
  empty:'Тишина с обеих сторон',
  sweep:'Единогласно!',
  tie:'Голоса поровну',
  win:'Дуэль решена!',
  none:'Никто не проголосовал'
};

function drum(i){
  // A separate expression for each of the two drums on the site's game tile.
  return `<svg class="bongoDrum" viewBox="0 0 100 90" aria-hidden="true" stroke="#211d29" stroke-linejoin="round" stroke-linecap="round" stroke-width="4">
    <path d="M7 23h86L83 74Q50 94 17 74Z" fill="var(--shell)"/>
    <path d="M16 65Q51 83 84 65L83 74Q50 94 17 74Z" fill="#ffda3c"/>
    <path d="M7 22Q51 1 93 22V31Q50 53 7 31Z" fill="#ffb534"/>
    <ellipse cx="50" cy="21" rx="43" ry="13" fill="#fff5d5"/>
    <path d="M23 20Q33 15 50 15" stroke="#fff"/>
    <g fill="none">${i?'<path d="M28 46l7 4-7 3m32-2q3-8 9-2"/>':'<path d="M29 51q4-9 10 0m22-1q4-9 10 0"/>'}
    <path d="M38 56Q48 60 60 55Q54 73 38 56Z" fill="#211d29" stroke-width="2.5"/>
    <path d="M24 56h5m41 0h5" stroke="#ee5577"/></g>
  </svg>`;
}

function side(r,i){
  const g=r.g, option=g.options?.[i], revealed=g.phase==='revealBongo';
  const selected=g.mine===i;
  const best=revealed && (option.voters.length>g.voted/2 || (g.reason==='miss' && option.lines.length));
  const frame=`bongoSide${!option?' waitingTurn':''}${selected?' picked':''}${best?' best':''}`;
  if(!option)return `<div class="${frame}" aria-hidden="true"><div class="bongoRest">${drum(i)}<span><i></i><i></i><i></i></span></div></div>`;
  const label=best?icon('crown'):selected?icon('check'):(i?'Б':'А');
  const triple=g.round===3;
  const joke=option.lines.map((s,n)=>`<span style="--n:${n}">${triple?'<small>'+esc(g.cues[n])+'</small>':''}${esc(s)}</span>`).join('');
  const body=`<span class="bongoLetter">${label}</span>
    <span class="bongoJoke">${joke||'Нет ответа'}</span>`;
  const card=g.canVote?btn('pickBongo:'+i,body,'bongoChoice'):`<div class="bongoChoice">${body}</div>`;
  return `<div class="${frame}"><div class="bongoBubble">${card}${drum(i)}</div>${revealed?attribution(r,option):''}</div>`;
}

function duel(r){
  const g=r.g, reveal=g.phase==='revealBongo', voting=g.phase==='voteBongo';
  const hint=reveal?outcomes[g.reason]:g.paused?'Пауза':!voting?'':g.canVote?(g.round===3?'Чья история смешнее?':'Какая шутка смешнее?'):
    g.mine!==null?'Голос принят!':'Твоя дуэль. Решают остальные.';
  const label=g.round===3?'Финал · 1 на 1':'Раунд '+g.round;
  return `<section class="card bongoStage bongoShow" aria-label="Дуэль шуток">
    <div class="bongoDuelHead">
      <div class="bongoMeta">
        <span class="bongoRoundName">${label}</span>
        ${tag('Дуэль '+g.number+' из '+g.count)}
        <span class="bongoMultiplier">×${g.round}</span>
        <div class="bongoTime${voting?'':' quiet'}">${timer(g)}</div>
      </div>
      <h2 aria-live="polite">${words(g.prompt)}</h2>
    </div>
    <div class="bongoPair${g.round===3?' triple':''}" aria-live="polite">${side(r,0)}${side(r,1)}</div>
    <div class="bongoHint" role="status">${hint}</div>
    ${g.canVote && g.bisAvailable?`<label class="bongoBis"><input type="checkbox" id="bis">
      <span><b>Бис! +150</b> к моему голосу <small>Один раз за игру</small></span></label>`:''}
    <div class="bongoProgress">${progress(g)}</div>
  </section>`;
}

function intermission(g){
  const final=g.round===2;
  return `<section class="card bongoStage bongoShow bongoBreak">
    ${tag(final?'Финал · Очки ×3':'Раунд 2 · Очки ×2')}
    <img src="/bongo.svg" alt="">
    <h2>${heading[g.round+1]}</h2>
    <p>${final?'Один на один. Три реплики решат исход дуэли.':'Ещё два задания. За каждую шутку вдвое больше очков!'}</p>
    ${timer(g)}</section>`;
}

function board(r,host){
  const list=ranks(r);
  const best=list.filter(p=>p.score===list[0].score);
  const winners=best.map(p=>name(r,p.id)).join(', ');
  return `<section class="card bongoBoard">
    <div class="bongoWin">${icon('cup')}
      <div><h2>${best.length===1?'Победитель':'Ничья'}</h2>
      <h3 class="bongoChamps">${winners}</h3></div></div>
    ${scores(r)}
    ${host?btn('restart','Сыграть ещё раз '+icon('arrow'),'primary large'):note('Ведущий может начать ещё одну партию.')}
  </section>`;
}
function controls(g){
  const next={writeBongo:'Закончить приём ответов',promptBongo:'Показать ответы',previewBongo:'Второй ответ',
    secondBongo:'К голосованию',voteBongo:'Закрыть голосование',
    revealBongo:g.number<g.count?'Следующая дуэль':g.round===3?'Итоги игры':'Дальше',boardBongo:'Начать раунд'};
  return `<div class="bongoTools">
    ${btn('pauseBongo',g.paused?'Продолжить':'Пауза','tool')}
    ${btn(['writeBongo','voteBongo'].includes(g.phase)?'askNextBongo':'nextBongo',next[g.phase]+icon('arrow'),'tool',disabled(g.paused))}</div>`;
}

export function renderBongo(r){
  const g=r.g, host=r.host===r.me, over=g.phase==='finished';
  const left=`<div class="bongoTitle"><h2>Бонго<span>хлыст</span></h2>
    ${note(g.players.includes(r.me)?'Ты в игре':'Ты в жюри')}</div>`;
  const tools=btn('qr',icon('link')+r.code.slice(0,3)+' '+r.code.slice(3),'tool','aria-label="Пригласить в комнату '+r.code+'"')+
    (host?btn('askLobby',icon('undo')+'В комнату','tool'):'');
  let content;
  if(over)content=board(r,host);
  else if(g.phase==='boardBongo')content=intermission(g);
  else if(g.phase==='writeBongo')content=`<section class="card bongoStage bongoWrite">
    <div class="bongoRound"><div>${tag(g.round===3?'Финал':'Раунд '+g.round+' / 3')}${tag('Очки ×'+g.round)}
      <h3>${heading[g.round]}</h3></div>${timer(g)}</div>
    ${writing(r)}
    <div class="bongoProgress" role="status">${progress(g)}</div>
  </section>`;
  else content=duel(r);
  return `<div class="bongoGame round${g.round} ${g.phase}">
    <div class="gameTop between">${left}<div class="row">${tools}</div></div>
    ${g.paused?'<p class="message">Игра на паузе</p>':''}
    ${content}
    ${host&&!over?controls(g):''}
  </div>`;
}

// Keep the keyboard, current animation and live ballot in place on presence updates.
export function refreshBongo(r,previous){
  const g=r.g;
  if(!previous || g.phase!==previous.phase || g.paused!==previous.paused || g.phase==='finished')return false;
  if(g.phase==='writeBongo'){
    if(g.tasks.find(t=>!t.lines)?.id!==previous.tasks.find(t=>!t.lines)?.id)return false;
  }else if(g.phase==='voteBongo' && (g.mine!==previous.mine||g.canVote!==previous.canVote))return false;
  const indicator=document.querySelector('.bongoProgress');
  if(indicator)indicator.innerHTML=progress(g);
  return true;
}
