import {icon,ava,esc,button as btn,disabled} from './ui.js';

export const dareRules=`
  <h2>Слабо?</h2>
  <p>Понадобятся ведущий и минимум двое гостей. Играют все. Соберитесь вместе или созвонитесь, чтобы слышать ответы. В комнате можно выбрать 5, 10 или 15 раундов и один из двух наборов заданий.</p>
  <h3>1. Назови свою цену</h3>
  <p>Ставка показывает, сколько разных ответов ты обещаешь дать за 20 секунд. Нажми на число от 2 до 20. Первую ставку ждём 20 секунд, после каждого повышения даём всем ещё 8 секунд на торги. Ставить можно и с нулевым счётом.</p>
  <p>Перебивай чужую ставку или жми «Пас» до конца раунда. Когда все соперники спасовали, ставка достигла 20 или время вышло, отвечает лидер. Если ставок нет, никто не теряет очки.</p>
  <h3>2. Уложись в 20 секунд</h3>
  <p>Начать может отвечающий или судья. После отсчёта «3, 2, 1» называй ответы вслух. Судья нажимает «+1» за каждый подходящий ответ. Повторы и разные формы одного слова считаются один раз.</p>
  <p>Обычно судит ведущий. Если он сам выиграл торги, судит другой участник. Все видят, кто назначен судьёй.</p>
  <h3>3. Рискни очками</h3>
  <p>По сигналу судья проверяет число ответов, исправляет ошибки и подтверждает результат. Обещал 7 и назвал хотя бы 7? Получаешь 7 очков. Назвал меньше? Теряешь 7. Счёт может уйти в минус.</p>
  <p>Ведущий может пропустить неудобное задание или вернуть результат на проверку до начала следующего раунда. Побеждает наибольший счёт, возможна ничья.</p>`;

const player=(r,id)=>r.people.find(p=>p.id===id);
const me=(r,id)=>r.me===id;
const name=(r,id)=>esc(player(r,id)?.name||'Ждём подключения');
const score=n=>String(n).replace('-','−');
const ordered=r=>r.people.slice().sort((a,b)=>b.score-a.score);
const plural=new Intl.PluralRules('ru');
const answers=n=>n+' '+({one:'ответ',few:'ответа',many:'ответов'}[plural.select(n)]||'ответов');
const hint=text=>'<p class="note">'+text+'</p>';
const timing=g=>`<div class="whoClock${g.paused?' stopped':''}" role="timer" aria-label="Секунд осталось"><b id="seconds">${Math.ceil(g.remainingMs/1000)}</b><small>${g.paused?'пауза':'сек'}</small></div>`;
const both=r=>player(r,r.g.leader)?.online && player(r,r.g.judge)?.online;
const judgeName=r=>r.g.judge===r.me?'ты':name(r,r.g.judge);
function pause(r){
  const g=r.g, blocked=g.phase==='speaking'&&!both(r);
  return btn(g.paused?'resumeDare':'pauseDare',g.paused?'Продолжить':'Пауза','tool',disabled(g.paused&&blocked));
}

export function bidOptions(g){
  return '<h2>Сколько назовёшь?</h2><p id="bidHint">'+(g.bid?'Сейчас лидирует ставка '+g.bid+'. Выбери число больше.':'Одно нажатие отправит ставку. У тебя будет 20 секунд на ответ.')+'</p>'+
    '<div class="allBids">'+Array.from({length:19},(_,i)=>btn('raiseDare:'+(i+2),i+2,'',disabled(i+2<=g.bid)+' data-amount="'+(i+2)+'"')).join('')+'</div>';
}

function board(r,final=false){
  const g=r.g, list=ordered(r);
  const rows=list.map(p=>{
    const bidding=g.phase==='bidding';
    let status='';
    if(!p.online)status='Нет связи';
    else if(!final && g.phase!=='result'){
      if(p.id===g.leader)status=bidding?'Ставка · '+g.bid:'Отвечает';
      else if(bidding && g.passed.includes(p.id))status='Пас';
      else if(bidding && !g.participants.includes(p.id))status='Со следующего раунда';
      else if(p.id===g.judge)status='Судья';
    }
    const lead=final?p.score===list[0].score:p.id===g.leader;
    const rank=list.findIndex(x=>x.score===p.score)+1;
    return `<div class="darePlayer${lead?' top':''}${p.online?'':' offline'}">
      ${final?'<span class="place">'+rank+'</span>':''}${ava(p.avatar)}
      <div>${esc(p.name)}${p.id===r.me?' <small>(ты)</small>':''}${status?'<small class="status">'+status+'</small>':''}</div>
      <b>${score(p.score)}</b></div>`;
  }).join('');
  return final?'<div class="finalRanks">'+rows+'</div>':
    `<aside class="card scores dareScores"><h3>${icon('cup')}Счёт</h3><div class="darePlayers">${rows}</div><div class="mc">${icon('crown')}Ведущий · ${name(r,r.host)}</div></aside>`;
}

export function refreshDareBoard(r){
  document.querySelector('.dareScores').outerHTML=board(r);
}

function auction(r,h){
  const g=r.g, out=g.passed.includes(r.me), leader=me(r,g.leader), late=!g.participants.includes(r.me);
  const can=!out&&!leader&&!late&&!g.paused;
  const title=g.paused?'Торги на паузе':!g.bid?'Торги открыты':leader?'Ты лидируешь!':'Лучшая ставка';
  const subtitle=!g.bid?'Ждём первую ставку':name(r,g.leader)+' · '+answers(g.bid);
  const values=g.bid?[1,2,3].map(d=>g.bid+d).filter(n=>n<=20):[3,5,7];
  const info=g.paused?'Ведущий продолжит торги.':late?'Ты участвуешь со следующего раунда.':out?'Ты спасовал. Ждём окончания торгов.':
    leader?'Если тебя перебьют, ты сможешь поднять ставку снова.':'';
  const bids=g.bids.slice(-4).reverse().map(b=>'<span>'+esc(player(r,b.id).name)+' <b>'+b.amount+'</b></span>').join('');
  return `<div class="dareLine"><div><p>${title}</p><h3>${subtitle}</h3></div>${timing(g)}</div>
    ${can?`<div class="bidPad">
        <h3>Сколько назовёшь за 20 секунд?</h3>
        <div class="bidButtons">${values.map(n=>btn('raiseDare:'+n,n,'primary','aria-label="Ставка '+n+'"')).join('')}
          ${!g.bid||g.bid<17?btn('bidOptions','Ещё','moreBid'):''}
        </div>
        <div class="between"><span>Нажми на число, чтобы сделать ставку</span>${btn('passDare','Пас','passBid')}</div>
      </div>`:'<div class="dareWait">'+info+'</div>'}
    ${bids?'<div class="bidLog"><small>Последние ставки</small>'+bids+'</div>':''}
    ${h?'<div class="dareTools">'+pause(r)+(g.bid?btn('askCloseDare','Закрыть торги','tool'):'')+'</div>':''}`;
}

function roles(r){
  const g=r.g;
  return `<div class="dareRoles">
    <span>${ava(player(r,g.leader).avatar)}<span>${me(r,g.leader)?'Отвечаешь ты':name(r,g.leader)}</span></span>
    <span>Судья · ${judgeName(r)}</span>
  </div>`;
}

function ready(r){
  const g=r.g, speaker=me(r,g.leader), judge=me(r,g.judge), can=speaker||judge;
  const online=both(r);
  const detail=!online?'Для старта нужны отвечающий и судья на связи.':speaker?'Называй разные ответы вслух после обратного отсчёта.':
    judge?'Ты судья. Отмечай каждый новый подходящий ответ кнопкой «+1».':'После обратного отсчёта слушайте ответы и следите за повторами.';
  return roles(r)+`<div class="winnerBid"><span>Торги закрыты</span><h2>${answers(g.bid)} за 20 секунд</h2>
    <p>Успех <b>+${g.bid}</b> · Провал <b>−${g.bid}</b></p></div>
    <p class="readyInfo">${detail}</p>
    ${can?btn('startDareClock','Начать отсчёт '+icon('arrow'),'primary large',disabled(!online)):hint('Отсчёт запустит судья или отвечающий.')}`;
}

function countdown(r){
  return roles(r)+`<div class="onYourMarks"><h3>Приготовься! Нужно ${answers(r.g.bid)}</h3>
    ${timing(r.g)}<p>Начинай после сигнала</p></div>`;
}

function meter(g){
  const done=g.answers>=g.bid;
  return `<div class="attemptHead"><h3>${done?'Ставка выполнена!':'Засчитано'}</h3>
      <div><b>${g.answers}</b> из ${g.bid}</div></div>
      <div class="segments" style="--cells:${g.bid}">${Array.from({length:g.bid},(_,i)=>'<span class="'+(i<g.answers?'lit':'')+'"></span>').join('')}</div>`;
}

function verdict(g){
  const ok=g.answers>=g.bid;
  return `<div class="darePreview ${ok?'won':'lost'}">${ok?'Ставка выполнена':'Ставка не выполнена'}<b>${ok?'+':'−'}${g.bid}</b></div>`;
}

// Never replace the referee's buttons as other taps are being acknowledged.
export function refreshCounter(r){
  const g=r.g;
  document.getElementById('dareMeter').innerHTML=meter(g);
  const preview=document.getElementById('darePreview');
  if(preview)preview.innerHTML=verdict(g);
  const minus=document.querySelector('[data-do="countDare:-1"]'), plus=document.querySelector('[data-do="countDare:1"]');
  if(minus)minus.disabled=g.answers===0||g.paused;
  if(plus)plus.disabled=g.answers>=20||g.paused;
}

function attempt(r,h){
  const g=r.g, review=g.phase==='review', judge=me(r,g.judge), speaker=me(r,g.leader);
  const title=review?'Проверка ответов':g.paused?'Время на паузе':speaker?'Отвечай вслух!':judge?'Считай ответы!':'Время пошло!';
  const detail=review?(judge?'Сверь число ответов. Вычти повторы и добавь пропущенные.':'Судья проверяет число ответов.'):
    !both(r)?'Ждём подключения судьи и отвечающего.':g.paused?'Чтобы продолжить, судья или ведущий должен снять паузу.':
    judge?'Нажимай «+1» за каждый новый ответ. Повторы не считаются.':speaker?'Называй разные варианты до сигнала.':'Ответы отмечает судья.';
  return `${roles(r)}
    <div class="dareLine"><div><h3>${title}</h3>${hint(detail)}</div>${review?'':timing(g)}</div>
    <div id="dareMeter" aria-live="polite">${meter(g)}</div>
    ${judge?`<div class="countKeys">
        ${btn('countDare:-1','−1','minusAnswer',disabled(g.answers===0||g.paused)+' aria-label="Вычесть один ответ"')}
        ${btn('countDare:1','+1 <span>Засчитать</span>','positive',disabled(g.answers>=20||g.paused))}
      </div>`:''}
    ${review?'<div id="darePreview">'+verdict(g)+'</div>':''}
    ${review&&judge?btn('settleDare','Подтвердить результат','primary large'):''}
    ${!review&&(h||judge)?'<div class="dareTools">'+pause(r)+(judge?btn('stopDare','К проверке '+icon('arrow'),'tool'):'')+'</div>':''}`;
}

function result(r,h){
  const g=r.g, {reason,delta}=g.result, ok=delta>0, scored=reason==='scored', last=g.number===g.count;
  const title=!scored?(reason==='empty'?'Нет ставок':'Задание пропущено'):ok?'Ставка сыграла!':'Не хватило ответов';
  const detail=scored?name(r,g.leader)+' · '+g.answers+' из '+g.bid:'Счёт не изменился';
  return `<div class="dareResult ${scored?ok?'won':'lost':''}">
    <div><h2>${title}</h2><p>${detail}</p></div><b>${ok?'+':''}${score(delta)}</b></div>
    ${h?btn('nextDare',(last?'Показать итоги':'Следующий раунд')+icon('arrow'),'primary large')+
      '<div class="dareTools">'+(scored?btn('undoDare',icon('undo')+'К проверке','tool'):'')+(last?'':btn('askEndDare','Завершить игру','plain'))+'</div>':hint('Ведущий откроет '+(last?'итоги игры.':'следующий раунд.'))}`;
}

function finished(r,h){
  const list=ordered(r), high=list[0].score, winners=list.filter(p=>p.score===high);
  return `<section class="card dareFinish">
    <div class="winner">${icon('cup')}<h2>${winners.length>1?'Ничья!':'Победитель аукциона'}</h2></div>
    <p class="message">${winners.length===list.length?'Все набрали поровну':winners.map(p=>esc(p.name)).join(', ')} · ${score(high)}</p>
    ${board(r,true)}
    ${h?btn('restart','Вернуться в комнату '+icon('arrow'),'primary large'):hint('Ждём выбора следующей игры.')}</section>`;
}
export function renderDare(r){
  const h=r.host===r.me, g=r.g, done=g.phase==='finished';
  const stage={bidding:auction,ready,countdown,speaking:attempt,review:attempt,result}[g.phase];
  return `<div class="gameTop between dareTop"><h2>Слабо?</h2>${h&&!done?btn('askLobby',icon('undo')+'В комнату','tool'):''}</div>
    ${done?finished(r,h):`<div class="playarea dareArea">
    <section class="card dareCard">
      <div class="darePrompt"><div class="dareTags"><span class="tag">Раунд ${g.number} / ${g.count}</span><b>${r.dareSpicy?'Погорячее 18+':'Классика'}</b></div>
        <h2>${esc(g.prompt)}</h2><img src="/dare.svg" alt=""></div>
      ${stage(r,h)}
      ${h&&g.phase!=='result'?btn('askSkipDare','Пропустить задание','plain dareSkip'):''}
    </section>
    ${board(r)}
  </div>`}`;
}
