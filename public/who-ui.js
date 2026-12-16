import {icon,ava,esc,button as btn,disabled} from './ui.js';

export const whoRules=`
  <h2>Кто из нас, блин?</h2>
  <p>Ведущий и минимум двое друзей играют вместе. На партию выпадает 15 вопросов. Выберите «Классику» или «Погорячее 18+» и договоритесь, что любой вопрос можно пропустить.</p>
  <h3>1. Кого подозреваем?</h3>
  <p>Нажми на карточку друга, которому больше всего подходит описание. За себя голосовать нельзя. В режиме «С именами» после выбора все увидят, кто за кого голосовал.</p>
  <h3>2. Если поровну</h3>
  <p>При ничьей за первое место остальные выбирают ещё раз только между лидерами. Если в лидерах оказались все, голосуют все. Повторную ничью решает жребий.</p>
  <h3>3. Оправдайся за 20 секунд</h3>
  <p>Докажи, что друзья ошиблись, придумай алиби или рассмеши их так, чтобы поверили. Остальные могут задавать вопросы вслух. Ведущий может поставить таймер на паузу.</p>
  <h3>4. Верю или не верю?</h3>
  <p>У всех, кроме выбранного игрока, есть 12 секунд на тайный вердикт. Больше «Верю» даёт игроку <b>+2 очка</b>, больше «Не верю» — <b>−1</b>. При равенстве или без голосов счёт не меняется.</p>
  <h3>5. Финальный рывок</h3>
  <p>В вопросах 13–15 очки удваиваются до <b>+4</b> и <b>−2</b>. Кто наберёт больше всех очков, станет мастером отмазок. Если лидеров несколько, они разделят победу. Четыре шуточных титула раздаём отдельно по голосам первого выбора в каждом раунде.</p>`;

const titles=['Главная крыса компании','Последняя надежда человечества','Ходячий красный флаг','Главный клоун вечера'];
const symbols=['🐀','🧠','🚩','🤡'];
const person=(r,id)=>r.people.find(p=>p.id===id);
const who=(r,id)=>esc(person(r,id).name);
const names=(r,ids)=>ids.map(id=>who(r,id)).join(', ');
const plural=new Intl.PluralRules('ru');
const votes=n=>n+' '+({one:'голос',few:'голоса',many:'голосов'}[plural.select(n)]||'голосов');
const number=n=>String(n).replace('-','−');
const ordered=r=>r.people.slice().sort((a,b)=>b.score-a.score);

function question(r){
  const g=r.g, jury=['verdict','outcome'].includes(g.phase);
  const privacy=jury?icon('lock')+'Тайный вердикт':g.revealVotes?icon('eye')+'С именами':icon('lock')+'Анонимно';
  return `<div class="whoQuestion${g.multiplier===2?' double':''}">
    <div class="whoTags"><span class="tag">Вопрос ${g.number} / ${g.count}</span>
      ${g.multiplier===2?'<span class="doubleTag">Очки ×2</span>':''}
      <span class="whoPrivacy">${privacy}</span>
    </div>
    <h2>${esc(g.prompt)}</h2>
    <img src="/who.svg" alt="">
  </div>`;
}

function breakdown(r){
  const g=r.g, count=g.results.reduce((n,row)=>n+row.total,0);
  return '<div class="tallies">'+g.results.map(row=>{
    const voters=row.voters?.length?'<div class="whoVoters">Выбрали · '+names(r,row.voters)+'</div>':'';
    return `<div class="countRow${g.leaders.includes(row.id)?' most':''}">
      ${ava(person(r,row.id).avatar)}
      <div class="countCell">
        <div class="between"><b>${who(r,row.id)}</b><strong>${votes(row.total)}</strong></div>
        <div class="countBar"><div style="width:${100*row.total/(count||1)}%"></div></div>
        ${voters}
      </div>
    </div>`;
  }).join('')+'</div>';
}

function progress(g,title){
  return `<div class="whoLead between" aria-live="polite"><h3>${title}</h3>
    <span class="tag">${g.voted.length} из ${g.eligible.length}</span></div>`;
}

function ballot(r,h){
  const g=r.g, active=g.eligible.includes(r.me), can=active&&!g.mine, tie=g.phase==='runoff';
  const waiting=g.eligible.filter(id=>!g.voted.includes(id) && person(r,id).online);
  const title=tie?'Переголосование':!active?'Ты в игре со следующего вопроса':g.mine?'Голос принят!':'Кого выбираешь?';
  let note=can?'Одно нажатие — и голос отправлен.':'';
  if(tie){
    note='У лидеров по '+votes(g.results[0].total)+'. '+(g.mine?'Твой голос принят.':can?'Выбери, кто будет оправдываться.':
      g.candidates.includes(r.me)?'Ты среди лидеров. Выбирают остальные.':'Сейчас выбирают другие игроки.');
    note+=' Если снова поровну, решит жребий.';
  }
  const choices=g.candidates.map(id=>{
    const p=person(r,id),self=id===r.me, voted=g.mine===id;
    const hint=self?'Это ты':voted?'Твой голос':!p.online?'Нет связи':'';
    const body=ava(p.avatar)+'<span>'+esc(p.name)+(hint?'<small>'+hint+'</small>':'')+'</span>'+(voted?'<i>'+icon('check')+'</i>':'');
    const cls='suspect'+(self?' myself':'')+(voted?' selected':'');
    return can&&!self?btn('nominate:'+id,body,cls):'<div class="'+cls+'">'+body+'</div>';
  }).join('');
  return `${progress(g,title)}
    ${note?'<p class="note">'+note+'</p>':''}
    <div class="suspects${g.candidates.length===2?' pair':''}">${choices}</div>
    ${!can && waiting.length?'<p class="note">Ждём · '+names(r,waiting)+'</p>':''}
    ${h?'<div class="pollTools">'+btn('askSkipWho','Пропустить вопрос','plain')+
      btn('askTally','Подвести итог сейчас','tool',disabled(!g.voted.length))+'</div>':''}
    ${tie?'<h3 class="firstVotes">Первое голосование</h3>'+breakdown(r):''}`;
}

function speaker(r,title){
  const g=r.g, p=person(r,g.leaders[0]);
  return `<div class="defense">
      <div><p>${title}</p><div class="defenders"><span>${ava(p.avatar)}${esc(p.name)}</span></div></div>
      <div class="whoClock${g.paused?' stopped':''}" role="timer" aria-label="Осталось секунд"><b id="seconds">${Math.ceil(g.remainingMs/1000)}</b><small>${g.paused?'пауза':'сек'}</small></div>
    </div>`;
}
function controls(g,label){
  return '<div class="clockControls">'+btn(g.paused?'resumeClock':'pauseClock',g.paused?'Продолжить':'Пауза')+btn('nextWho',label+icon('arrow'),'primary')+'</div>';
}

function defend(r,h){
  const g=r.g, mine=g.leaders[0]===r.me;
  const title=mine?'Тебя выбрали! Оправдывайся':'Кто оправдывается';
  const lot=g.byLot?'<p class="lot">Снова поровну! Выбор сделал жребий.</p>':'';
  const tip=mine?'Убеди друзей, что это не про тебя.':'Задавайте вопросы. Потом решите, верите ли вы.';
  return speaker(r,title)+lot+
    `<div class="stakes"><b>${tip}</b><span>Поверят <strong>+${2*g.multiplier}</strong></span><span>Не поверят <strong>−${g.multiplier}</strong></span></div>`+
    (h?controls(g,'К вердикту'):g.paused?'<p class="note">Ведущий поставил таймер на паузу.</p>':'')+
    breakdown(r);
}

function verdict(r){
  const g=r.g, mine=g.leaders[0]===r.me, active=g.eligible.includes(r.me);
  const title=mine?'Твоя судьба в руках друзей':g.mine?'Твой голос принят!':active?'Веришь оправданию?':'Друзья решают';
  const buttons=btn('judgeWho:yes',icon('check')+'Верю!','positive')+btn('judgeWho:no',icon('close')+'Не верю','negative');
  return speaker(r,'Сейчас решают судьбу игрока')+progress(g,title)+
    (active&&!g.mine?'<div class="juryButtons">'+buttons+'</div>':'')+
    '<p class="note juryNote">'+(mine?'За своё оправдание голосовать нельзя. ':'')+'Покажем только итог. Кто как проголосовал, останется в тайне.</p>';
}

function outcome(r,h){
  const g=r.g, {yes,no,delta}=g.verdict, last=g.count===g.number;
  const label=delta>0?'Оправдание принято!':delta<0?'Не прокатило!':yes+no?'Мнения разделились':'Никто не проголосовал';
  const points=delta>0?'+'+delta:delta<0?number(delta):'±0';
  return speaker(r,'Вердикт друзей')+
    `<div class="decision ${delta>0?'believed':delta<0?'doubted':''}" role="status">
      <div><h3>${label}</h3><p>Верю · ${yes}<span>Не верю · ${no}</span></p></div>
      <strong>${points}</strong></div>`+
    (h?controls(g,last?'К наградам':'Дальше')+(last?'':btn('askEndWho','Завершить игру','plain endPoll')):
      '<p class="note juryNote">'+(g.paused?'Ведущий поставил таймер на паузу.':last?'Дальше — награды вечера.':'Скоро следующий вопрос.')+'</p>');
}

function rankings(r,final=false){
  const list=ordered(r), high=list[0].score;
  return `<div class="whoRanks${final?' allRanks':''}"><h3>${icon('cup')}${final?'Итоговый счёт':'Счёт за оправдания'}</h3>
    <div class="rankGrid">${list.map(p=>`<div class="scoreChip${p.score===high && high>0?' leading':''}">
      ${ava(p.avatar)}<span>${esc(p.name)}${p.id===r.me?' (ты)':''}</span><b>${number(p.score)}</b></div>`).join('')}</div>
    ${final?'':'<p class="note">'+(r.g.multiplier===2?'Двойные очки! За оправдание +4 или −2.':'За оправдание +2 или −1. В последних трёх раундах очки удваиваются.')+'</p>'}
  </div>`;
}

function awards(r,h){
  const list=ordered(r), top=list.filter(p=>p.score===list[0].score);
  const cards=r.g.awards.map(({cat,total,leaders})=>{
    const winners=leaders.map(id=>'<span>'+ava(person(r,id).avatar)+who(r,id)+'</span>').join('');
    return `<div class="awardCard">
       <span class="awardArt" aria-hidden="true">${symbols[cat]}</span>
       <h3>${titles[cat]}</h3>
       <div class="defenders">${winners||'Без победителя'}</div>
       ${total?'<p>'+(leaders.length>1?'По ':'')+votes(total)+'</p>':''}
    </div>`;
  }).join('');
  const title=top.length===list.length?'Ничья!':top.length>1?'Мастера отмазок':'Мастер отмазок';
  return `<section class="card whoAwards">
    <div class="winner">${icon('cup')}<h2>${title}</h2></div>
    ${top.length===list.length?'':'<p class="message">'+top.map(p=>esc(p.name)).join(', ')+'</p>'}
    ${rankings(r,true)}
    <h3>Шуточные номинации</h3>
    <div class="awardsGrid">${cards}</div>
    ${h?btn('restart','Вернуться в комнату '+icon('arrow'),'primary large'):'<p class="note">Сделай скриншот на память!</p>'}
  </section>`;
}
export function renderWho(r) {
  const h=r.me===r.host, g=r.g, done=g.phase==='finished';
  const stage={nominate:ballot,runoff:ballot,defend,verdict,outcome}[g.phase];
  return `<div class="whoGame">
    <div class="gameTop between bluffTop"><h2>Кто из нас, блин?</h2>
      ${h&&!done?btn('askLobby',icon('undo')+'В комнату','tool'):''}</div>
    ${done?awards(r,h):`<section class="card whoStage">
      ${question(r)}
      ${stage(r,h)}
      ${rankings(r)}
    </section>`}
  </div>`;
}

// The server owns the deadline. Render the remaining time without changing the game locally.
let timer;
export function clock(g,sound){
  clearInterval(timer);
  if(!g?.clockMs)return;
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
    el.parentElement.style.setProperty('--time',100*ms/g.clockMs+'%');
    if(!ms)clearInterval(timer);
  }
  paint();
  if(!g.paused && g.remainingMs>0)timer=setInterval(paint,90);
}
