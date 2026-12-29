import {icon,ava,esc,button as btn} from './ui.js';

const person=(r,id)=>r.people.find(p=>p.id===id);
const who=(r,id)=>esc(person(r,id).name)+(r.me===id?' <small>(ты)</small>':'');
const levels=['Слабый','Средний','Сильный'];
const signalSent='Сигнал отправлен. Пока остальные думают, его можно изменить.';
const variations=['Тише','Так же','Громче'];
const symbols=['↓','→','↑'];
const strip=(n=3)=>`<span aria-hidden="true" class="radioBars">${[1,2,3].map(i=>'<i class="'+(i<=n?'lit':'')+'"></i>').join('')}</span>`;
const signalIcon=(shift,n)=>shift?'<strong aria-hidden="true">'+symbols[n]+'</strong>':strip(n+1);

export const radioGuide=`<h2>Сила руки</h2>
  <p>Пять лучших карт из твоих и общих. В списке каждая следующая комбинация сильнее предыдущей.</p>
  <ol class="radioGuideList">
    <li><b>Старшая карта</b> — без совпадений</li>
    <li><b>Пара</b> — две карты одного ранга</li>
    <li><b>Две пары</b> — например, две десятки и два туза</li>
    <li><b>Тройка</b> — три одинаковых ранга</li>
    <li><b>Стрит</b> — пять подряд, туз может идти перед двойкой</li>
    <li><b>Флеш</b> — пять одной масти</li>
    <li><b>Фулл-хаус</b> — тройка и пара</li>
    <li><b>Каре</b> — четыре карты одного ранга</li>
    <li><b>Стрит-флеш</b> — пять подряд одной масти. От десятки до туза — роял-флеш</li>
  </ol>
  <p>При одинаковой комбинации сравниваем её ранг, затем оставшиеся карты лучшей пятёрки от старшей к младшей. Масти равны. Полностью равные руки можно ставить в любом порядке.</p>`;

export const radioRules=`<h2>Радиобанда</h2>
  <p>Вы одна команда из 2–6 человек. Выиграйте три раздачи раньше, чем случатся три сбоя. Не показывайте карты и не называйте свою комбинацию. Общайтесь сигналами.</p>
  <h3>1. Передай сигнал</h3>
  <p>У тебя две личные карты. На столе три общих. Оцени, насколько сильна твоя рука по сравнению с другими. Все увидят сигналы после последнего ответа.</p>
  <h3>2. Измени громкость</h3>
  <p>Откроется четвёртая карта. Если чувствуешь себя увереннее, выбери «Громче», если слабее — «Тише». Можно оставить как есть.</p>
  <h3>3. Настройте порядок</h3>
  <p>После пятой карты команда выстроится по сигналам. В начале должна быть слабейшая рука, в конце сильнейшая. Нажми на товарища, чтобы поменяться местами. После перестановки все подтверждают порядок заново. Когда все согласны, карты откроются.</p>
  <h3>Шумоподавление</h3>
  <p>Один раз за партию при единственной перепутанной паре приёмник сам исправит ошибку. Команда получит победу.</p>`+radioGuide.replace('<h2>Сила руки</h2>','<h3>Сила руки</h3>');

export function radioLobby(r,host){
  const options=[2,3,4,5,6].map(n=>`<option value="${n-1}" ${n===r.limit+1?'selected':''}>${n}</option>`).join('');
  const away=r.people.some(p=>!p.online);
  return `<div class="radioLobby">
    ${host?'<label>Игроков вместе с ведущим<select id="capacity">'+options+'</select></label>':''}
    <p class="note">${away?'Дождитесь всех участников или освободите места тех, кто ушёл.':r.people.length===1?'Для старта нужен ещё один игрок. ':''}
    Вы одна команда. Определите, у кого карты сильнее, общаясь только сигналами.</p></div>`;
}

const suits={s:['пики','M12 1C9 6 2 9 2 14C2 19 8 21 11 17L9 23H15L13 17C16 21 22 19 22 14C22 9 15 6 12 1Z'],
  h:['черви','M12 22C8 18 1 13 1 8C1 1 9 0 12 6C15 0 23 1 23 8C23 13 16 18 12 22Z'],
  d:['бубны','M12 0L22 12L12 24L2 12Z'],
  c:['трефы','M9 10C3 2 16 -3 17 6Q17 8 15 10C24 7 25 21 17 20Q15 20 13 17L15 23H9L11 17Q9 20 7 20C-1 21 0 7 9 10Z']};
const rankNames={A:'Туз',K:'Король',Q:'Дама',J:'Валет',T:'10'};
function face(card,index,active=true){
  if(!card)return `<span class="radioCard faceDown" aria-label="Карта закрыта" role="img">${strip()}</span>`;
  const [rank,suit]=card;
  const [name,path]=suits[suit];
  const pip=`<svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" d="${path}"/></svg>`;
  return `<span class="radioCard${'dh'.includes(suit)?' redSuit':''}${active?'':' unused'}" style="--deal:${index}" role="img" aria-label="${rankNames[rank]||rank} ${name}">
    <b>${rank==='T'?'10':rank}</b>${pip}</span>`;
}
const tiny=cards=>'<span class="radioTiny">'+cards.map((c,i)=>face(c,i)).join('')+'</span>';

function table(g){
  const community=Array.from({length:5},(_,i)=>face(g.community[i],i,g.result||g.best.includes(g.community[i]))).join('');
  return `<section class="card radioTable">
    <div class="radioTableHead"><h3>Общие карты</h3>${btn('radioGuide',icon('help')+'Комбинации','radioGuide')}</div>
    <div class="radioCommunity">${community}</div>
    <div class="radioPersonal">
      <div class="radioPocket">${g.hand.map((c,i)=>face(c,i+3,g.best.includes(c))).join('')}</div>
      <div><p>Твои карты</p><h3>${esc(g.label)}</h3>
      <span class="radioBest">Лучшая пятёрка</span>${tiny(g.best)}</div>
    </div>
  </section>`;
}
function sendSignal(g,me){
  const shift=g.phase==='shiftRadio';
  const options=shift?variations:levels;
  const current=(shift?g.shifts:g.signals)[me];
  const buttons=options.map((title,i)=>{
    const value=shift?i-1:i;
    return btn(g.phase+':'+value,signalIcon(shift,i)+title,'radioOption','aria-pressed="'+(current===value)+'"');
  });
  return `<section class="card radioSend">
    <h3>${shift?'Как изменилась твоя рука?':'Какой сигнал передашь?'}</h3>
    <p class="note">${shift?'Открылась четвёртая карта. Сравни свои шансы с остальными.':'Оцени силу своей руки. Комбинацию держи в секрете.'}</p>
    <div class="radioOptions">${buttons.join('')}</div>
    <p class="radioFeedback" role="status">${current===undefined?'Сигналы откроются, когда ответят все.':signalSent}</p>
  </section>`;
}

function signalBadge(g,id){
  const level=g.signals[id],shift=g.shifts[id];
  if(level===undefined)return '';
  return `<span class="radioBadge">${strip(level+1)}<span>${levels[level]}</span>
    ${shift!==undefined?`<b aria-label="${variations[shift+1]}" title="${variations[shift+1]}">${symbols[shift+1]}</b>`:''}</span>`;
}

function crewRow(r,id,index){
  const g=r.g, sorting=g.phase==='tuneRadio', me=r.me===id, p=person(r,id);
  const ready=g.ready.includes(id);
  const status=!p.online?'Нет связи':ready?'Готов':sorting?'Меняемся':'Думает';
  const body=`${sorting?'<b class="radioSlot">'+(index+1)+'</b>':''}${ava(p.avatar)}
    <span class="radioName">${who(r,id)}${!p.online?'<small class="away">Нет связи</small>':''}</span>
    ${signalBadge(g,id)}
    <span class="radioStatus${ready?' done':''}" aria-label="${status}" title="${status}">${!p.online?'×':ready?icon('check'):sorting&&!me?'⇅':'…'}</span>`;
  const cls='radioCrewRow'+(me?' own':'')+(p.online?'':' offline');
  return sorting&&!me?btn('swapRadio:'+id,body,cls,'aria-label="Поменяться местами с '+esc(p.name)+'"'):`<div class="${cls}">${body}</div>`;
}

function crew(r){
  const g=r.g, sorting=g.phase==='tuneRadio', list=sorting?g.order:g.players;
  const confirmed=g.ready.includes(r.me);
  return `<section class="card radioCrew">
    <div class="between"><h3>${sorting?'Ваш порядок':'Команда'}</h3>
      <span class="tag" aria-live="polite">${sorting?'Согласны':'Готовы'} · ${g.ready.length}/${list.length}</span></div>
    ${sorting?'<p class="note">От самой слабой руки сверху до самой сильной внизу. Нажми на игрока, чтобы поменяться местами.</p>':''}
    <div class="radioCrewList">${list.map((id,i)=>crewRow(r,id,i)).join('')}</div>
    ${sorting?btn('readyRadio',icon('check')+(confirmed?'Отменить согласие':'Подтвердить порядок'),(confirmed?'positive':'primary')+' large','aria-pressed="'+confirmed+'"'):''}
    ${sorting?'<p class="radioFeedback" role="status">'+(confirmed?'Когда все согласятся, карты откроются.':'После любого обмена нужно подтвердить порядок заново.')+'</p>':''}
  </section>`;
}

function results(r){
  const g=r.g, result=g.result, end=g.phase==='finished', host=r.me===r.host;
  const won=end?g.wins===3:result.success;
  const title=end?(won?'Связь установлена!':'Связь потеряна'):result.saved?'Помеха устранена!':won?'Чистый сигнал!':'Сбой на линии';
  const line=result.saved?'Шумоподавление исправило одну пару. Раздача ваша!':result.success?'Все руки встали в верном порядке.':'В этот раз порядок не совпал.';
  const rows=result.correct.map((id,i)=>{
    const hand=result.hands[id],was=g.order.indexOf(id);
    return `<details class="radioBreakdown"><summary class="radioResultRow${result.wrong.includes(id)?' misplaced':''}">
      <span class="radioSlot">${i+1}</span>${ava(person(r,id).avatar)}
      <div class="radioName">${who(r,id)}<small>${esc(hand.label)}${was!==i?' · было '+(was+1):''}</small></div>
      ${tiny(hand.hand)}<span class="radioExpand" aria-hidden="true">${icon('plus')}</span></summary>
      <div class="radioFive">Лучшая пятёрка ${tiny(hand.best)}</div></details>`;
  });
  const button=host?btn(end?'restart':'nextRadio',(end?'В комнату':'Следующая раздача')+icon('arrow'),'primary large'):'<p class="note">Ждём ведущего</p>';
  return `<section class="card radioCrew radioResults">
    <div class="radioOutcome${won?' won':''}">${won?icon('cup'):strip(1)}<h2>${title}</h2></div>
    <p class="note">${line}</p>
    <h3>От слабой к сильной</h3>
    <div class="radioCrewList">${rows.join('')}</div>${button}</section>`;
}

export function renderRadio(r){
  const g=r.g,final=!!g.result,sorting=g.phase==='tuneRadio',host=r.me===r.host;
  return `<div class="radioGame ${g.phase}">
    <div class="gameTop between">
      <h2><img src="/radio.svg" alt="">Радио<span>банда</span></h2>
      <div class="row"><b class="tag">Раздача ${g.number}</b>
      ${host&&g.phase!=='finished'?btn('askLobby',icon('undo')+'В комнату','tool'):''}</div>
    </div>
    <div class="radioMeter">
      <span>${icon('cup')} Победы <b>${g.wins}/3</b></span>
      <span>${icon('close')} Сбои <b>${g.losses}/3</b></span>
      <span class="radioShield${g.shield?'':' spent'}" title="Один раз за партию приёмник исправит одну перепутанную пару">
        ${strip(g.shield?3:0)} Шумоподавление ${g.shield?'включено':'использовано'}</span>
    </div>
    <div class="radioLayout">
      <div class="radioLeft">${table(g)}
        ${final||sorting?'':sendSignal(g,r.me)}
        ${sorting?'<p class="radioFinalTip">Все пять карт открыты. Начальный порядок составлен по вашим сигналам.</p>':''}
      </div>
      ${final?results(r):crew(r)}
    </div>
  </div>`;
}

// Leave action targets in place as teammates signal or approve the same order.
export function refreshRadio(r,previous){
  const g=r.g;
  if(r.step!==previous.step || g.result || r.people.some((p,i)=>p.online!==previous.people[i]?.online))return false;
  const panel=document.querySelector('.radioCrew');
  if(!panel)return false;
  const fragment=document.createElement('template');
  fragment.innerHTML=crew(r);
  const tuning=g.phase==='tuneRadio';
  if(!tuning){
    panel.replaceWith(fragment.content);
    const selection=g.phase==='signalRadio'?'signals':'shifts';
    if(g[selection][r.me]!==previous.g[selection][r.me]){
      const chosen=g[selection][r.me];
      for(const button of document.querySelectorAll('.radioOption')){
        button.setAttribute('aria-pressed',String(button.dataset.do===g.phase+':'+chosen));
      }
      document.querySelector('.radioFeedback').textContent=signalSent;
    }
  }else{
    const next=fragment.content;
    panel.querySelector('.tag').replaceWith(next.querySelector('.tag'));
    const marks=next.querySelectorAll('.radioStatus');
    panel.querySelectorAll('.radioStatus').forEach((el,i)=>el.replaceWith(marks[i]));
    if(g.ready.includes(r.me)!==previous.g.ready.includes(r.me)){
      panel.querySelector('.large').replaceWith(next.querySelector('.large'));
      panel.querySelector('.radioFeedback').replaceWith(next.querySelector('.radioFeedback'));
    }
  }
  return true;
}
