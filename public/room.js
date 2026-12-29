import {renderRadio,radioLobby} from './radio-ui.js';
import {icon,ava,esc,button as btn,levels,disabled} from './ui.js';
import {gamePicker,renderBluff} from './bluff-ui.js';
import {renderWho} from './who-ui.js';
import {renderBongo,bongoSettings} from './bongo-ui.js';
import {renderDare} from './dare-ui.js';

const byId=(r,id)=>r.people.find(p=>p.id===id);
const guests=r=>r.people.filter(p=>p.id!==r.host);
const who=(r,id)=>esc(byId(r,id)?.name);
const tally=x=>x.toLocaleString('ru-RU');
const note=s=>'<p class="note">'+s+'</p>';
const msg=s=>'<p class="message" aria-live="polite">'+s+'</p>';
const tag=(s,cls='')=>'<span class="tag '+cls+'">'+s+'</span>';
const header=(title,right='')=>'<div class="between"><h2>'+title+'</h2>'+right+'</div>';
function person(r,p,end='',cls=''){
  return `<div class="person ${cls} ${p.online?'':'offline'}">${ava(p.avatar)}<div class="pname">${esc(p.name)}${p.id===r.me?' <small>(ты)</small>':''}${p.online?'':'<small class="away">Нет связи</small>'}</div>${end}</div>`;
}
const quizPacks={
  personal:'Кто знает меня лучше?',
  newyear:'Новый год',
  classic:'Классика',
  cinema:'Кино и мультфильмы',
  science:'Наука и природа'
};
function quizSettings(r,host){
  if(r.mode!=='quiz')return '';
  const selected=r.quizPack||'personal';
  if(!host)return msg('Своя игра · '+quizPacks[selected]);
  const options=Object.entries(quizPacks).map(([id,label])=>btn('quizPack:'+id,
    label+(id===selected?icon('check'):''),'quizPack','aria-pressed="'+(id===selected)+'"')).join('');
  return `<fieldset class="quizSets"><legend>Категория вопросов</legend><div>${options}</div>
    ${note(selected==='personal'?'Личные вопросы о ведущем.':'Два раунда по 20 вопросов и финал. Чем выше цена, тем сложнее вопрос.')}</fieldset>`;
}
function lobby(r,h,first){
  const bongo=r.mode==='bongo', radio=r.mode==='radio';
  const all=guests(r), players=all.filter(p=>!p.spectator), online=players.filter(p=>p.online);
  const me=byId(r,r.me);
  const role=bongo && !h?btn('bongoRole:'+me.id,me.spectator?'Стать игроком':'Перейти в зрители','tool',
    disabled(me.spectator && players.length>=r.limit)):'';
  const count=bongo||radio?(players.length+1)+' / '+(r.limit+1):all.length+' / '+r.limit;
  const bluff=r.mode==='bluff', poll=r.mode==='who', dare=r.mode==='dare', need=radio||r.mode==='quiz'?1:2;
  const disclosure=`<label>Итоги голосования<select id="disclosure"><option value="secret">Анонимно</option><option value="open" ${r.revealVotes?'selected':''}>С именами</option></select></label>`;
  const pack=`<label class="packChoice">Вопросы<select id="whoPack"><option value="spicy">Погорячее 18+</option><option value="classic" ${!r.spicy?'selected':''}>Классика</option></select></label>`;
  const dareRounds=`<label>Раундов<select id="dareRounds">${[5,10,15].map(n=>'<option '+(r.dareRounds===n?'selected':'')+'>'+n+'</option>').join('')}</select></label>`;
  const darePack=`<label class="packChoice">Задания<select id="darePack"><option value="spicy">Погорячее 18+</option><option value="classic" ${!r.dareSpicy?'selected':''}>Классика</option></select></label>`;
  const details=dare?note((h?'':'Раундов · '+r.dareRounds+' · '+(r.dareSpicy?'Погорячее 18+. ':'Классика. '))+
    (online.length<need?'Для старта нужны ведущий и двое гостей. ':'')+'Все торгуются. Кто назовёт большее число, тот отвечает вслух за 20 секунд.'):
    poll?note('15 вопросов · '+(r.spicy?'Погорячее 18+':'Классика')+' · '+(h && online.length<need?'Ждём ещё '+(need-online.length===1?'одного игрока. ':'двух игроков. '):'')+
    (r.revealVotes?'При выборе игрока видны имена голосовавших.':'При выборе игрока видны только числа.')+' Вердикт всегда тайный. Ведущий тоже играет.'):'';
  const firstTurn=`<label>Первый ход<select name="id" id="first" ${disabled(!online.length)}>${online.length?online.map(p=>'<option value="'+p.id+'" '+(first===p.id?'selected':'')+'>'+esc(p.name)+'</option>').join(''):'<option>Нет игроков</option>'}</select></label>`;
  const rounds=`<label>Раундов<select id="rounds">${[5,10,15,25,50].map(n=>'<option '+(r.count===n?'selected':'')+'>'+n+'</option>').join('')}</select></label>`;
  return gamePicker(r.mode,h)+`<div class="lobby">
    <section class="card invite">
      <h2>Комната игры</h2>
      ${note('Поделись кодом или ссылкой с друзьями')}
      ${btn('copy',r.code.slice(0,3)+' '+r.code.slice(3)+icon('copy'),'code','aria-label="Скопировать код '+r.code+'"')}
      <button class="mobileQr plain" data-do="qr">Показать QR-код</button>
      <button class="qrBtn"  aria-label="Увеличить QR-код" data-do="qr"><img src="/qr/${r.code}?game=${r.mode}" alt="QR-код комнаты"></button>
      ${btn('link',icon('link')+'Скопировать ссылку','accent large')}
    </section>
    <section class="card waiting">
      ${header(bongo||radio?'Игроки':'Участники',tag(count))}
      ${person(r,byId(r,r.host),tag(icon('crown')+'Ведущий','yellow'),'host')}
      <div class="roster">
        ${all.map(p=>person(r,p,(p.spectator?tag('Зритель'):'')+(h?btn('member:'+p.id,icon('more'),'plain','aria-label="Настроить игрока '+esc(p.name)+'"'):''))).join('')}
        ${all.length?'':'<div class="empty"><img src="'+(radio?'/radio.svg':bongo?'/bongo.svg':dare?'/dare.svg':poll?'/who.svg':bluff?'/bluff.svg':'/star.svg')+'" alt="">Ждём игроков…</div>'}
      </div>
      ${h?`<form id="start" class="stack">
        ${quizSettings(r,h)}
        ${radio?radioLobby(r,h):bongo?bongoSettings(r,h,online.length):`<div class="slots"><label>Мест<select id="capacity">${levels(r.limit,need)}</select></label>
        ${dare?dareRounds:poll?disclosure:bluff?rounds:firstTurn}</div>`}
        ${dare?darePack:poll?pack:''}
        ${details}
        ${bluff?note(online.length<need?'Для старта нужны хотя бы два игрока на связи.':'Ты пишешь свой ответ, а друзья пытаются тебя скопировать.'):''}
        <button class="primary large" ${disabled(online.length<need||(radio&&online.length<all.length))}>Начать игру ${icon('arrow')}</button>
      </form>`:(bongo?bongoSettings(r,h,online.length)+role:radio?radioLobby(r,h):quizSettings(r,h))+msg('Ждём старта от ведущего')+details+(bluff?note('Раундов в игре · '+r.count+'. Придумай ответ от лица ведущего и попробуй обмануть друзей.'):'')}
    </section>
  </div>`;
}
function scoreboard(r,players){
  const g=r.g, c=g.current, over=g.phase==='finished';
  const lead=g.phase==='board'?g.chooser:c?.winner||c?.player;
  const rows=players.slice().sort((a,b)=>b.score-a.score).map(p=>{
    const missed=c?.failed.includes(p.id);
    const gain=g.gains?.[p.id];
    return person(r,p,(gain?'<span class="gain">+'+gain+'</span>':'')+'<b class="pts">'+tally(p.score)+'</b>',(lead===p.id?'lead ':'')+(missed?'missed':''));
  });
  return `<aside class="card scores">
    <h3>${icon('cup')}${over?'Результаты':'Счёт'}</h3>
    <div class="roster">${rows.join('')}</div>
    <div class="mc">${icon('crown')} Ведущий · ${who(r,r.host)}</div>
  </aside>`;
}
function board(r,h){
  const g=r.g, yours=g.chooser===r.me;
  return `<div class="boardTop">
      <div class="row">${ava(byId(r,g.chooser).avatar)}<h3>${yours?'Твой ход!':('Выбирает '+who(r,g.chooser))}</h3></div>
      ${note('Осталось '+g.remaining+' из 20')}
    </div>
    <div class="grid">${g.board.map(({title,cells},i)=>`
      <div class="topic"><h3>${esc(title)}</h3>
      <div class="costs">${cells.map(({price,used},j)=>btn('pick:'+i+':'+j,used?icon('check'):price,'tile'+(used?' used':''),disabled(used||(!h&&!yours))+' aria-label="'+esc(title)+' за '+price+'"')).join('')}</div>
      </div>`).join('')}</div>
    ${h?note('Игрок выбирает на своём устройстве. Ты тоже можешь открыть вопрос.'):''}`;
}
function wager(type,min,max){
  return `<form id="${type}" class="wager">
    <label>Ставка от ${tally(min)} до ${tally(max)}
      <span class="amount"><input id="amount" name="amount" type="number" step="1" min="${min}" max="${max}" inputmode="numeric" placeholder="${min}" required>${btn('all','Всё','plain')}</span>
    </label><button class="primary">Поставить</button></form>`;
}
function key(text,secret){
  return `<div class="key">${secret?'<span>'+icon('lock')+'Только для ведущего</span>':'<span>Правильный ответ</span>'}<strong>${esc(text)}</strong></div>`;
}
function question(r,h,me,ps){
  const g=r.g, c=g.current, stage=g.phase;
  const mine=me.id===c.player, caller=me.id===c.by;
  const name=who(r,c.player), chooser=who(r,c.by);
  const label={cat:'Кот в мешке',auction:'Аукцион',normal:''}[c.kind];
  const head=`<div class="qhead">${tag(esc(c.title))}${tag(tally(c.price),'yellow')}${label&&c.q?tag(label,'pink'):''}</div>`+note('Выбор игрока · '+chooser);
  let body='',footer='';
  if(c.q)body='<h2 class="question">'+esc(c.q)+'</h2>';
  if(c.a)body+=key(c.a,stage!=='reveal');
  if(stage==='cat'){
    body+=`<div class="bigcat">${ava(0)}</div><h2>Кот в мешке!</h2>
      ${msg(caller?'Кому передашь вопрос?':chooser+' выбирает, кому передать вопрос')}
      ${h?note('При необходимости можешь выбрать за игрока.'):''}`;
    if(h||caller)footer='<div class="row">'+ps.filter(p=>p.id!==c.by&&p.online).map(p=>btn('give:'+p.id,ava(p.avatar)+esc(p.name),'choiceBtn')).join('')+'</div>';
  }
  if(stage==='price'){
    body+='<h2>Кот в мешке!</h2>'+msg(mine?'Тебе передали вопрос. Выбери цену.':name+' выбирает цену вопроса');
    if(h||mine)footer='<div class="row">'+[100,500].map(v=>btn('price:'+v*(1+g.round),tally(v*(1+g.round)),'primary bigPrice')).join('')+'</div>';
  }
  if(stage==='auction'){
    const can=ps.filter(p=>p.online&&p.id!==c.player&&p.score>c.price&&!c.passed.includes(p.id));
    body+='<h2>Аукцион</h2>'+msg('Лучшая ставка · '+name+' · '+tally(c.price));
    if(can.length)body+=note('Могут повысить ставку — '+can.map(p=>esc(p.name)).join(', '));
    else body+=note('Ставку больше некому перебить');
    if(h)footer=btn('award','Завершить торги','primary');
    else if(can.includes(me))footer=wager('bid',c.price+1,me.score)+btn('pass','Пас','plain');
    else footer=note(mine?'Ты лидируешь! Дождись конца торгов.':c.passed.includes(me.id)?'Ты вне торгов.':'Твоих баллов не хватает для новой ставки.');
  }
  if(stage==='read')footer=h?btn('open',icon('buzz')+'Открыть кнопку','primary large'):btn('wait',icon('lock')+'Ведущий читает вопрос','large','disabled');
  if(stage==='open'){
    if(h)footer=msg('Кнопка открыта. Кто быстрее?');
    else if(c.failed.includes(me.id))footer=msg('Ты уже отвечал. Попытка у соперников.');
    else footer=btn('buzz',icon('buzz')+'Жми!','primary large buzzer');
  }
  if(stage==='answer'){
    body+=msg(mine?'Ты отвечаешь! Скажи ответ вслух.':'Отвечает '+name);
    if(h)footer='<div class="row grade">'+btn('grade:yes',icon('check')+'Верно','positive')+btn('grade:no',icon('close')+'Неверно','negative')+'</div>';
  }
  if(c.failed.length)body+=note('−'+tally(c.price)+' · '+c.failed.map(id=>who(r,id)).join(', '));
  if(stage==='reveal'){
    body+=msg(c.winner?'+'+tally(c.price)+' · '+who(r,c.winner):'Никто не угадал');
    if(h)footer=btn('next',(g.remaining?'К темам':g.round?'К финалу':'Во второй раунд')+icon('arrow'),'primary');
  }else if(h)footer+=btn('askClose','Закрыть вопрос','plain');
  return head+'<div class="qbody">'+body+'</div><div class="qactions">'+footer+'</div>';
}
function final(r,h,me,players){
  const {phase,final:f}=r.g, list=f.entries, mine=list.find(e=>e.id===me.id);
  const waiting=list.filter(e=>phase==='bet'?!e.betSent:!e.answerSent);
  const done=phase==='finished', judge=phase==='judge'&&h;
  let content=tag('Тема · '+esc(f.title),'yellow'), action='';
  if(done){
    const high=Math.max(...players.map(p=>p.score));
    const top=players.filter(p=>p.score===high);
    content='<div class="winner">'+icon('cup')+'<h2>'+(top.length===1?'Победа!':'Ничья!')+'</h2>'+msg(top.map(p=>esc(p.name)).join(', ')+' · '+tally(high))+'</div>';
    if(!list.length)content+=note('Никто не набрал положительный счёт. Финал не разыгрывался.');
    if(h)action=btn('askRestart','Сыграть ещё раз','primary');
  }
  if(f.q && list.length)content+='<h2 class="question">'+esc(f.q)+'</h2>';
  if(f.a && list.length)content+=key(f.a,judge);
  if(['bet','write'].includes(phase)){
    if(phase==='bet')content+='<h2>Тайная ставка</h2>'+note(h?'Дождись ставок и открой вопрос.':mine?'Поставь от одного балла до всей суммы. После ставки ведущий откроет вопрос.':'Игроки делают ставки.');
    if(!h&&!mine)content+=msg('Ты смотришь финал. Играют участники с положительным счётом.');
    if(phase==='bet'){
      if(mine)action=mine.betSent?msg('Ставка принята · '+tally(mine.bet)):wager('bet',1,me.score);
      if(h)action=btn(waiting.length?'askWrite':'write','Открыть вопрос','primary');
    }else{
      if(mine)action=mine.answerSent?msg('Твой ответ · '+esc(mine.answer)):`<form class="stack" id="submit"><textarea name="text" id="text" required maxlength="300" rows="3" placeholder="Твой ответ" aria-label="Твой ответ"></textarea><button class="primary">Отправить ответ</button></form>`;
      if(h)action=btn(waiting.length?'askJudge':'judge','Проверить ответы','primary');
    }
    content+=note(waiting.length?'Ждём · '+waiting.map(e=>who(r,e.id)).join(', '):'Все готовы!');
  }
  if(judge||done){
    content+='<div class="reviews">'+list.map(e=>`<div>
      <strong>${who(r,e.id)} · ${e.correct===null?'':e.correct?'+':'−'}${tally(e.bet)}</strong>
      <p>${esc(e.answer||'Нет ответа')}</p>
      ${judge && e.answer?'<div class="row">'+btn('mark:'+e.id+':yes','Верно',e.correct===true?'positive':'')+btn('mark:'+e.id+':no','Неверно',e.correct===false?'negative':'')+'</div>':''}
    </div>`).join('')+'</div>';
    if(judge)action=btn('finish','Показать результаты','primary',disabled(list.some(e=>e.correct===null)));
  }else if(phase==='judge')content+=msg('Ведущий проверяет ответы…');
  return '<div class="qbody">'+content+'</div><div class="qactions">'+action+'</div>';
}
export function renderRoom(r,first){
  const h=r.me===r.host, me=byId(r,r.me), g=r.g, ps=guests(r);
  const banner=!byId(r,r.host).online?msg(g?.mode==='bongo' && !g.paused && g.clockMs?'Ведущий не в сети. Таймер продолжает идти.':'Ведущий не в сети. Ждём возвращения…'):'';
  if(!g)return banner+lobby(r,h,first);
  if(g.mode==='radio')return banner+renderRadio(r);
  if(g.mode==='bongo')return banner+renderBongo(r);
  if(g.mode==='dare')return banner+renderDare(r);
  if(g.mode==='who')return banner+renderWho(r);
  if(g.mode==='bluff')return banner+renderBluff(r,scoreboard(r,ps));
  const heading=g.phase==='finished'?'Итоги':g.final?'Финал':'Раунд '+(g.round+1);
  const controls=(h?'<div class="row">'+(r.undo?btn('undo',icon('undo')+'Отменить','tool'):'')+(!g.final?btn('manage',icon('gear')+'Управление','tool'):btn('askLobby',icon('undo')+'В комнату','tool'))+'</div>':tag('Твой счёт · '+tally(me.score),'yellow'));
  return banner+`<div class="gameTop between"><div class="row"><h2>${heading}</h2>${tag(quizPacks[r.quizPack||'personal'])}${h?tag('Ведущий','pink'):''}</div>${controls}</div>
    <div class="playarea">
      <section class="card stage">${g.phase==='board'?board(r,h):g.final?final(r,h,me,ps):question(r,h,me,ps)}</section>
      ${scoreboard(r,ps)}
    </div>`;
}
export function manage(r){
  return `<h2>Управление</h2>
    ${note('Нажми на счёт игрока, чтобы его изменить.')}
    <div class="roster">${guests(r).map(p=>person(r,p,
      (r.g.phase==='board' && p.id!==r.g.chooser && p.online?btn('turn:'+p.id,'Дать ход','plain'):'')+btn('fix:'+p.id,tally(p.score),'edit'))).join('')}</div>
    ${r.g.phase==='board'?btn('askAdvance',r.g.round?'Перейти к финалу':'Перейти во второй раунд','plain'):''}
    ${btn('askLobby',icon('undo')+'Сменить игру','tool')}`;
}
