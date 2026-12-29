import {icon,ava,esc,button as btn,disabled} from './ui.js';

export const bluffRules=`
  <h2>Я такого не говорил!</h2>
  <p>Нужны ведущий и хотя бы два игрока. Ведущий играет за себя, а остальные пробуют выдать себя за него. Среди ситуаций есть взрослые шутки.</p>
  <h3>1. Пишем ответы</h3>
  <p>Все видят одну ситуацию. Ведущий пишет, как действительно поступил бы. Игроки придумывают смешные, но правдоподобные ответы от его лица. Не показывайте экраны друг другу!</p>
  <h3>2. Ищем оригинал</h3>
  <p>Ведущий открывает голосование. Ответы перемешиваются и показываются без имён. Выбери настоящий ответ ведущего. За себя голосовать нельзя.</p>
  <h3>3. Разоблачение</h3>
  <p>За угаданный ответ получаешь <b>2 очка</b>. За каждого, кто поверил твоей выдумке, получаешь ещё <b>1 очко</b>. Ведущий очков не набирает.</p>
  <p>Одинаковые ответы объединяются. Каждый автор получает очки за всех, кто ему поверил. Совпал с ведущим? Получишь 2 очка без голосования.</p>
  <h3>Ведущему</h3>
  <p>Дождись друзей и открой голосование, а затем раскрой авторов. Неудобную ситуацию можно пропустить без начисления очков. После любого сыгранного раунда можно подвести итоги.</p>`;

const games=[
  ['quiz','Своя игра','Викторина · 2 раунда и финал','star'],
  ['bluff','Я такого не говорил!','Блеф · от 2 игроков · 18+','bluff'],
  ['who','Кто из нас, блин?','Голосование · 15 вопросов · 18+','who'],
  ['dare','Слабо?','Аукцион · 20 секунд на ответ','dare'],
  ['bongo','Бонгохлыст','Дуэли шуток · 3–8 игроков · 18+','bongo'],
  ['radio','Радиобанда','Командные карты · 2–6 игроков','radio']
];
export function gamePicker(mode,interactive,create=false) {
  return `<div class="gamePicker${create?' compact':''}" role="group" aria-label="Выбор игры">${games.map(([key,title,about,art])=>{
    const active=key===mode;
    const label=`<img src="/${art}.svg" alt=""><span><strong>${title}</strong><small>${about}</small></span><i>${active?icon('check'):''}</i>`;
    return btn((create?'choose':'mode')+':'+key,label,'gameChoice','aria-label="'+title+'" aria-pressed="'+active+'" '+disabled(!interactive));
  }).join('')}</div>`;
}

const get=(r,id)=>r.people.find(p=>p.id===id);
const who=(r,id)=>esc(get(r,id).name);
const names=(r,ids)=>ids.map(id=>who(r,id)).join(', ');
const label=text=>'<div class="bluffTip">'+text+'</div>';
const skip=()=>btn('askSkip','Пропустить ситуацию','plain');
const letter=i=>'АБВГДЕЖЗИКЛМН'[i];

function progress(r,h){
  const g=r.g, voting=g.phase==='vote';
  const submitted=voting?g.voted:g.written;
  const total=voting?g.totalEligible:r.people.length;
  const waiting=r.people.filter(p=>!submitted.includes(p.id) && (!voting||g.eligible.includes(p.id)));
  const title=voting?'Голоса':'Ответы';
  return `<div class="readyLine" aria-live="polite">
    <div class="between"><b>${total===submitted.length?'Все готовы!':title}</b><b>${submitted.length} из ${total}</b></div>
    <div class="meter"><div style="width:${100*submitted.length/(total||1)}%"></div></div>
    ${h&&waiting.length?'<p class="note">Ждём · '+waiting.map(p=>esc(p.name)+(p.online?'':' (нет связи)')).join(', ')+'</p>':''}
  </div>`;
}

function compose(r,h) {
  const g=r.g, submitted=g.mine!==null;
  const open=submitted && (g.written.length>=3 || (g.written.length===2 && r.people.filter(p=>p.online).length>=3));
  const all=g.written.length===r.people.length;
  const input=`<form id="line" autocomplete="off">
    <label for="lineText">${h?'Как бы ты ответил на самом деле?':'Придумай ответ от лица ведущего'}</label>
    <p class="note">${h?'Пиши как обычно. Друзья попробуют тебя скопировать.':'Пиши так, чтобы друзья поверили, что это '+who(r,r.host)+'.'}</p>
    <div class="wordbox"><textarea id="lineText" name="text" rows="3" maxlength="180" required placeholder="${h?'Твой настоящий ответ…':'Твоя версия…'}"></textarea><output id="letters" for="lineText">0 / 180</output></div>
    <button class="primary large">Отправить ответ ${icon('arrow')}</button>
  </form>`;
  const ready=`<div class="sealed">${icon('check')} Ответ принят</div>`;
  return (submitted?ready:input)+
    '<div class="bluffFooter">'+progress(r,h)+
    (h?`<div class="roundActions">${submitted?btn(all?'ballot':'askBallot','Начать голосование '+icon('arrow'),'primary',disabled(!open)):''}${skip()}</div>`:
      (submitted?'<p class="note">Когда ведущий откроет голосование, ищи его ответ.</p>':''))+'</div>';
}

function options(r,h){
  const g=r.g, reveal=g.phase==='reveal', matched=!h&&!g.eligible.includes(r.me);
  const mayVote=!h&&!matched&&!g.myVote&&!reveal;
  const cards=g.options.map((o,i)=>{
    const marked=o.key===g.myVote;
    let flags='', info='';
    if(reveal){
      if(o.real)flags+='<span class="tag green">'+icon('check')+'Ответ ведущего</span>';
      const others=o.authors.filter(id=>id!==r.host);
      const credit=o.real?'Совпали с ведущим':others.length===1?'Автор':'Авторы';
      if(others.length)info+='<p><b>'+credit+'</b> · '+names(r,others)+'</p>';
      info+='<p>'+(o.voters.length?'<b>Выбрали</b> · '+names(r,o.voters):'Никто не выбрал')+'</p>';
    }
    if(!h && o.own)flags+='<span class="tag">Твой ответ</span>';
    if(marked)flags+='<span class="tag yellow">Твой голос</span>';
    const cls='quoteCard'+(marked?' voted':'')+(o.real?' truth':'');
    const content=`<span class="optHead"><span class="letter">${letter(i)}</span>${flags}</span><strong>${esc(o.text)}</strong>${info?'<div class="credit">'+info+'</div>':''}`;
    return mayVote&&!o.own?btn('askGuess:'+o.key,content,cls):
      `<div class="${cls}${mayVote?' locked':''}">${content}</div>`;
  });
  const title=reveal?(h?'Кто кого обманул?':'За этот раунд · +'+(g.gains[r.me]||0)):
    h?'Какой ответ настоящий?':matched?'Ты написал то же, что и ведущий! +2 без голосования.':
      g.myVote?'Голос принят! Ждём раскрытия.':'Какой ответ написал '+who(r,r.host)+'?';
  let actions='';
  if(h && !reveal)actions=btn(g.voted.length===g.totalEligible?'show':'askShow',icon('eye')+'Раскрыть авторов','primary')+skip();
  if(h && reveal)actions=btn('another',(g.number===g.count?'Показать итоги':'Следующий раунд')+icon('arrow'),'primary')+
    (g.number===g.count?'':btn('askEnd','Завершить игру','plain'));
  return label(title)+'<div class="quotes">'+cards.join('')+'</div>'+
    '<div class="bluffFooter">'+(reveal?'':progress(r,h))+(actions?'<div class="roundActions">'+actions+'</div>':'')+'</div>';
}

function results(r,h){
  const players=r.g.summary.map(row=>({...row,...get(r,row.id)})).sort((a,b)=>b.score-a.score);
  const high=players[0].score, top=players.filter(p=>p.score===high);
  return `<section class="card bluffResults">
    <div class="winner">${icon('cup')}<h2>${top.length===1?'Победа!':'Ничья!'}</h2>
    <p class="message">${names(r,top.map(p=>p.id))} · ${high}</p></div>
    <div class="rankRow rankLegend"><span>Игрок</span><span>Угадал</span><span>Обманул</span><span>Очки</span></div>
    ${players.map(p=>`<div class="rankRow${p.score===high?' best':''}"><span>${ava(p.avatar)}${esc(p.name)}</span><b>${p.hits}</b><b>${p.fools}</b><strong>${p.score}</strong></div>`).join('')}
    <p class="note">За верный ответ +2, за каждый голос в пользу выдумки +1.</p>
    ${h?btn('restart','Вернуться в комнату '+icon('arrow'),'primary large'):'<p class="note">Ведущий может выбрать следующую игру.</p>'}
  </section>`;
}
export function renderBluff(r,scores) {
  const g=r.g, h=r.host===r.me, done=g.phase==='finished';
  const phases={compose:'Пишем ответы',vote:'Голосуем',reveal:'Разоблачение'};
  return `<div class="gameTop between bluffTop"><h2>Я такого не говорил!</h2>
    ${done?'':h?btn('askLobby',icon('undo')+'В комнату','tool'):'<span class="tag yellow">Твой счёт · '+get(r,r.me).score+'</span>'}</div>
    ${done?results(r,h):`<div class="playarea">
      <section class="card bluffStage">
        <div class="scenario">
          <div class="sceneTags"><span class="tag yellow">Раунд ${g.number} / ${g.count}</span><span class="scenePhase">${phases[g.phase]}</span></div>
          <h2>${esc(g.prompt)}</h2>
          <img src="/bluff.svg" alt="">
        </div>
        ${g.phase==='compose'?compose(r,h):options(r,h)}
      </section>
      ${scores}
    </div>`}`;
}
