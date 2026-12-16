import {icon,ava,esc,button as btn,disabled} from './ui.js';

export const whoRules=`
  <h2>Кто из нас, блин?</h2>
  <p>Понадобятся ведущий и хотя бы двое друзей. Играют все, включая ведущего. Соберитесь вместе или созвонитесь, чтобы слышать оправдания.</p>
  <h3>1. Покажи пальцем</h3>
  <p>В каждой партии 15 случайных вопросов из 100. Реши, кому больше всего подходит описание. Одно нажатие на карточку друга отправит твой голос. За себя голосовать нельзя.</p>
  <h3>2. Пусть объяснится!</h3>
  <p>Когда все проголосуют, откроются итоги. Обычно видно только число голосов. В режиме «С именами» вы ещё увидите, кто кого выбрал. Режим выбирает ведущий перед стартом.</p>
  <p>Кого выбрали чаще всего, у того 20 секунд на оправдания. При ничьей лидеры оправдываются вместе. Остальные задают вопросы вслух. Новая карточка появится автоматически.</p>
  <h3>3. Раздаём титулы</h3>
  <p>У каждого вопроса одна из четырёх шуточных номинаций. Титул получают все, кто собрал больше всего голосов в этой номинации.</p>
  <h3>Ведущему</h3>
  <p>Можно пропустить неудобный вопрос, досрочно открыть итоги голосования или поставить таймер на паузу, если спор в самом разгаре.</p>`;

const titles=['Главная крыса компании','Последняя надежда человечества','Ходячий красный флаг','Главный клоун вечера'];
const symbols=['🐀','🧠','🚩','🤡'];
const person=(r,id)=>r.people.find(p=>p.id===id);
const who=(r,id)=>esc(person(r,id).name);
const names=(r,ids)=>ids.map(id=>who(r,id)).join(', ');
const plural=new Intl.PluralRules('ru');
const votes=n=>n+' '+({one:'голос',few:'голоса',many:'голосов'}[plural.select(n)]||'голосов');

function question(g){
  return `<div class="whoQuestion">
    <div class="whoTags"><span class="tag">Вопрос ${g.number} / ${g.count}</span>
      <span class="whoPrivacy">${g.revealVotes?icon('eye')+'С именами':icon('lock')+'Анонимно'}</span>
    </div>
    <h2>${esc(g.prompt)}</h2>
    <img src="/who.svg" alt="">
  </div>`;
}

function ballot(r,h){
  const g=r.g, active=g.participants.includes(r.me), can=active&&!g.mine;
  const waiting=g.participants.filter(id=>!g.voted.includes(id) && person(r,id).online);
  const title=!active?'Ты в игре со следующего вопроса':g.mine?'Голос принят!':'Кого выбираешь?';
  const choices=g.participants.map(id=>{
    const p=person(r,id),self=id===r.me, voted=g.mine===id;
    const hint=self?'Это ты':voted?'Твой голос':!p.online?'Нет связи':'';
    const body=ava(p.avatar)+'<span>'+esc(p.name)+(hint?'<small>'+hint+'</small>':'')+'</span>'+(voted?'<i>'+icon('check')+'</i>':'');
    const cls='suspect'+(self?' myself':'')+(voted?' selected':'');
    return can&&!self?btn('nominate:'+id,body,cls):'<div class="'+cls+'">'+body+'</div>';
  }).join('');
  return `<div class="whoLead between" aria-live="polite"><h3>${title}</h3>
    <span class="tag">${g.voted.length} из ${g.participants.length}</span></div>
    ${can?'<p class="note">Одно нажатие — и голос отправлен.</p>':''}
    <div class="suspects">${choices}</div>
    ${!can && waiting.length?'<p class="note">Ждём · '+names(r,waiting)+'</p>':''}
    ${h?'<div class="pollTools">'+btn('askSkipWho','Пропустить вопрос','plain')+
      btn('askTally','Подвести итог сейчас','tool',disabled(!g.voted.length))+'</div>':''}`;
}

function defend(r,h){
  const g=r.g, tie=g.leaders.length>1, last=g.count===g.number;
  const title=tie?'Ничья! Оправдывайтесь вместе':g.leaders[0]===r.me?'Тебя выбрали! Оправдывайся':'Слово для оправданий';
  const winners=g.leaders.map(id=>'<span>'+ava(person(r,id).avatar)+who(r,id)+'</span>').join('');
  const table=g.results.map(row=>{
    const top=g.leaders.includes(row.id);
    const voters=row.voters?.length?'<div class="whoVoters">Выбрали · '+names(r,row.voters)+'</div>':'';
    return `<div class="countRow${top?' most':''}">
      ${ava(person(r,row.id).avatar)}
      <div class="countCell">
        <div class="between"><b>${who(r,row.id)}</b><strong>${votes(row.total)}</strong></div>
        <div class="countBar"><div style="width:${100*row.total/g.voted.length}%"></div></div>
        ${voters}
      </div>
    </div>`;
  }).join('');
  const next=last?'К наградам':'Дальше';
  return `<div class="defense">
      <div><p>${title}</p><div class="defenders">${winners}</div></div>
      <div class="whoClock${g.paused?' stopped':''}" role="timer" aria-label="Секунд на обсуждение"><b id="seconds">${Math.ceil(g.remainingMs/1000)}</b><small>${g.paused?'пауза':'сек'}</small></div>
    </div>
    ${h?'<div class="clockControls">'+btn(g.paused?'resumeClock':'pauseClock',g.paused?'Продолжить':'Пауза')+btn('nextWho',next+icon('arrow'),'primary')+'</div>':
      '<p class="note">'+(g.paused?'Ведущий поставил таймер на паузу.':'Когда время выйдет, '+(last?'покажем награды.':'появится новый вопрос.'))+'</p>'}
    <div class="tallies">${table}</div>
    ${h&&!last?btn('askEndWho','Завершить игру','plain endPoll'):''}`;
}

function awards(r,h){
  const cards=r.g.awards.map(({cat,total,leaders})=>{
    const winners=leaders.map(id=>'<span>'+ava(person(r,id).avatar)+who(r,id)+'</span>').join('');
    return `<div class="awardCard">
       <span class="awardArt" aria-hidden="true">${symbols[cat]}</span>
       <h3>${titles[cat]}</h3>
       <div class="defenders">${winners||'Без победителя'}</div>
       ${total?'<p>'+(leaders.length>1?'По ':'')+votes(total)+'</p>':''}
    </div>`;
  }).join('');
  return `<section class="card whoAwards">
    <div class="winner">${icon('cup')}<h2>Награды вечера</h2></div>
    <div class="awardsGrid">${cards}</div>
    ${h?btn('restart','Вернуться в комнату '+icon('arrow'),'primary large'):'<p class="note">Сделай скриншот на память!</p>'}
  </section>`;
}
export function renderWho(r) {
  const h=r.me===r.host, g=r.g, done=g.phase==='finished';
  return `<div class="whoGame">
    <div class="gameTop between bluffTop"><h2>Кто из нас, блин?</h2>
      ${h&&!done?btn('askLobby',icon('undo')+'В комнату','tool'):''}</div>
    ${done?awards(r,h):`<section class="card whoStage">
      ${question(g)}
      ${g.phase==='nominate'?ballot(r,h):defend(r,h)}
    </section>`}
  </div>`;
}

// The server owns the deadline. Render the remaining time without changing the game locally.
let timer;
export function clock(g,sound){
  clearInterval(timer);
  if(g?.phase!=='defend')return;
  const el=document.getElementById('seconds');
  const end=performance.now()+g.remainingMs;
  let previous;
  function paint(){
    const ms=g.paused?g.remainingMs:Math.max(0,end-performance.now());
    const sec=Math.ceil(ms/1000);
    if(sec!==previous){
      if(previous && sec>0 && sec<=3)sound(600,.08);
      el.textContent=sec;
      el.parentElement.classList.toggle('urgent',sec<=3&&!g.paused);
      previous=sec;
    }
    el.parentElement.style.setProperty('--time',ms/200+'%');
    if(!ms)clearInterval(timer);
  }
  paint();
  if(!g.paused && g.remainingMs>0)timer=setInterval(paint,90);
}
