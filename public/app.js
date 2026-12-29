import {radioRules,radioGuide,refreshRadio} from './radio-ui.js';
import {icon,esc,button as btn,names,rules,disabled} from './ui.js';
import {renderRoom,manage} from './room.js';
import {gamePicker,bluffRules} from './bluff-ui.js';
import {whoRules,clock} from './who-ui.js';
import {bongoRules,refreshBongo} from './bongo-ui.js';
import {dareRules,bidOptions,refreshCounter,refreshDareBoard} from './dare-ui.js';

const $=s=>document.querySelector(s), root=$('#root'), dialog=$('#dialog');
const read=(key,scope=localStorage)=>{try{return JSON.parse(scope.getItem(key))}catch{return null}};
function store(key,obj,scope=localStorage){try{scope.setItem(key,JSON.stringify(obj))}catch{}}
let room=null, ws, pin=true, muted=!!read('mute'), ctx, reconnect, wait=500, notifyTimer;
const params=new URL(location.href).searchParams;
let invite=params.get('room');
const game=['quiz','bluff','who','dare','bongo','radio'].includes(params.get('game'))?params.get('game'):null;
const draft={name:read('name')||'',code:/^\d{6}$/.test(invite)?invite:'',avatar:read('avatar')||0,limit:game==='radio'?5:game==='bongo'?7:8,mode:game&&!invite?'create':'join',game:game||'quiz'};
let session=read('seat',sessionStorage);
if((invite && session?.code!==invite) || (game && !invite))session=null;
const remember=()=>read('last');
const choose=(v,limit)=>Math.max(1,Math.min(limit,v));
function toast(message){
  const t=$('#toast');t.textContent=message;t.hidden=false;
  clearTimeout(notifyTimer);notifyTimer=setTimeout(()=>t.hidden=true,3200);
}
function displaySound(){
  const b=$('#sound');
  b.innerHTML=icon(muted?'mute':'audio');
  b.title=muted?'Включить звук':'Выключить звук';
  b.setAttribute('aria-label',b.title);
}
function sound(freq,duration=.12,delay=0){
  if(!ctx||muted)return;
  const osc=ctx.createOscillator(), vol=ctx.createGain(), now=ctx.currentTime+delay;
  osc.frequency.value=freq;osc.type='sine';
  vol.gain.setValueAtTime(.09,now);vol.gain.exponentialRampToValueAtTime(.001,now+duration);
  osc.connect(vol);vol.connect(ctx.destination);osc.start(now);osc.stop(now+duration);
}
function play(phase){
  if(room.g?.mode==='radio'){
    const notes=room.g.result?(room.g.result.success?[523,659,784,1047]:[494,392,330]):
      ({signalRadio:[392,523],shiftRadio:[523,659],tuneRadio:[659,784,988]}[phase]||[]);
    notes.forEach((v,i)=>sound(v,.22,i*.095));
    return;
  }
  if(room.g?.mode==='bongo'){
    // The two drums answer each other. Use the same audio switch as the rest of the site.
    const beats={promptBongo:[230,180],previewBongo:[255],secondBongo:[355]};
    if(beats[phase]){
      if(ctx&&!muted)beats[phase].forEach((pitch,i)=>{
        const at=ctx.currentTime+i*.13, drum=ctx.createOscillator(), gain=ctx.createGain();
        drum.frequency.setValueAtTime(pitch*1.65,at);
        drum.frequency.exponentialRampToValueAtTime(pitch,at+.07);
        gain.gain.setValueAtTime(.14,at);
        gain.gain.exponentialRampToValueAtTime(.001,at+.21);
        drum.connect(gain);gain.connect(ctx.destination);drum.start(at);drum.stop(at+.22);
      });
      return;
    }
    const notes={writeBongo:[392,523,659],voteBongo:[784,1047],
      revealBongo:room.g.reason==='sweep'?[523,659,784,1047,1319]:[659,784,1047],
      boardBongo:[392,494,587,784],finished:[523,659,784,1047,1319,1568]};
    notes[phase]?.forEach((v,i)=>sound(v,.32,i*.09));
    return;
  }
  if(room.g?.mode==='dare'){
    const notes={bidding:[440,659,880],ready:[784,523,784],countdown:[530],speaking:[1047],
      review:[440,330],result:room.g.result?.delta>0?[523,659,784,1047]:room.g.result?.delta<0?[392,330,247]:[440],
      finished:[523,659,784,1047,1319,1568]};
    notes[phase]?.forEach((v,i)=>sound(v,phase==='speaking'?.55:.32,i*.09));
    return;
  }
  if(room.g?.mode==='who'){
    const points=room.g.verdict?.delta;
    const notes={nominate:[587,784],runoff:[659,587,659],defend:[392,523,659,784],verdict:[784,988],
      outcome:points>0?[523,784,1047]:points<0?[392,330,262]:[523,523],finished:[523,659,784,1047,1319,1568]};
    notes[phase]?.forEach((v,i)=>sound(v,.3,i*.09));
    return;
  }
  if(room.g?.mode==='bluff'){
    const notes={compose:[440,659],vote:[660,880,660],reveal:[392,523,659,784],finished:[523,659,784,1047,1319]};
    notes[phase]?.forEach((v,i)=>sound(v,.32,i*.095));
    return;
  }
  if(phase==='open'){sound(750);sound(990,.16,.08)}
  if(phase==='answer')sound(420,.25);
  if(['cat','auction','finished','bet'].includes(phase)) [523,659,784,1047].forEach((v,i)=>sound(v,.4,i*.1));
  if(phase==='reveal')sound(room.g.current.winner?880:215,.3);
}
function unlock(){
  if(!muted && window.AudioContext){
    ctx??=new AudioContext();
    if(ctx.state==='suspended')ctx.resume();
  }
}
function modal(markup,kind=''){
  dialog.innerHTML=btn('cancel',icon('close'),'circle x','aria-label="Закрыть"')+markup;
  dialog.dataset.kind=kind;
  dialog.showModal();dialog.scrollTop=0;
}
function confirmAction(title,text,label,action,cls='primary'){
  modal('<h2>'+title+'</h2><p>'+text+'</p><div class="row">'+btn('cancel','Отмена')+btn(action,label,cls)+'</div>','confirm');
}
function hero(){
  if(draft.game==='radio')return `<div class="radioHero">
    <div class="badge">${icon('user')} Одна команда · 2–6 игроков</div>
    <h1>Радио<span>банда</span></h1>
    <p>Угадайте, у кого карты сильнее. Общайтесь только сигналами.</p>
    <img class="star" src="/radio.svg" alt="">
  </div>`;
  if(draft.game==='bongo')return `<div class="bongoHero">
    <div class="badge">${icon('buzz')} 3–8 игроков · 18+</div>
    <h1>Бонго<span>хлыст</span></h1>
    <p>Один вопрос, две шутки. Чья смешнее, решают друзья.</p>
    <img class="star" src="/bongo.svg" alt="">
  </div>`;
  const art={quiz:'star',bluff:'bluff',who:'who',dare:'dare'}[draft.game];
  const title={quiz:'Своя<br><span>игра</span>',bluff:'Я такого<br>не <span>говорил!</span>',who:'Кто из нас,<br><span>блин?</span>',dare:'Ну что,<br><span>слабо?</span>'}[draft.game];
  return `<div class="badge">${icon('cake')} ${art==='who'?'15 вопросов · 18+':art==='dare'?'Аукцион · 20 секунд':'6 игр для компании'}</div>
    <h1>${title}</h1>
    <img class="star${art==='star'?'':' talk'}" src="/${art}.svg" alt="">`;
}
function updateTitle(game){
  document.title=game==='radio'?'Радиобанда — Жми!':game==='bongo'?'Бонгохлыст — Жми!':'Жми! — Шесть игр для компании';
}
function seats(mode,value){
  const max=mode==='radio'?5:mode==='bongo'?7:12;
  return Math.max(['quiz','radio'].includes(mode)?1:2,choose(value,max));
}
function home(){
  const create=draft.mode==='create';
  $('#exit').hidden=true;
  const last=remember();
  root.className='home';
  draft.limit=seats(draft.game,draft.limit);
  updateTitle(draft.game);
  root.innerHTML=`
    <section class="intro">${hero()}</section>
    <section class="card entry${create?' creating':''}">
      <div class="tabs">
        ${btn('joinTab',icon('login')+'Войти в игру',create?'':'selected','aria-pressed="'+!create+'"')}
        ${btn('createTab',icon('plus')+'Создать игру',create?'selected':'','aria-pressed="'+create+'"')}
      </div>
      <form id="enter">
        ${create?gamePicker(draft.game,true,true):''}
        <fieldset><legend>Выбери аватар</legend>
          <div class="avatars">${names.map((n,i)=>`<label class="choice" title="${n}"><input type="radio" class="avatar" style="--av:${i}" name="avatar" aria-label="${n}" value="${i}" ${draft.avatar===i?'checked':''}><b>${icon('check')}</b></label>`).join('')}</div>
        </fieldset>
        <label>${create?'Имя ведущего':'Твоё имя'}<span class="input">${icon('user')}<input id="name" name="name" placeholder="Введи имя" maxlength="20" required autocomplete="nickname" value="${esc(draft.name)}"></span></label>
        ${!create&&draft.game==='bongo'?`<label class="asSpectator"><input type="checkbox" name="spectator">Войти зрителем</label>`:''}
        ${create?`<label>Сколько мест для гостей?<span class="counter">${btn('less',icon('minus'),'','aria-label="Меньше"')}<output id="lim">${draft.limit}</output>${btn('more',icon('plus'),'','aria-label="Больше"')}</span></label>
        ${pin?`<label>Пароль ведущего<span class="input">${icon('lock')}<input name="pin" type="password" placeholder="Введи пароль" required autocomplete="current-password"></span></label>`:''}`
        :`<label>Код комнаты<span class="input">${icon('hash')}<input id="code" name="code" inputmode="numeric" placeholder="6 цифр от ведущего" required autocomplete="off" value="${draft.code}"></span></label>`}
        <button class="primary large" type="submit">${create?'Создать комнату':'Войти в комнату'} ${icon('arrow')}</button>
      </form>
      ${last && !create && (!invite||invite===last.code)?btn('return','Вернуться как '+esc(last.name)+' · '+last.code,'plain return'):''}
    </section>`;
}
function syncClock(g){
  // Only warn about the last three seconds when somebody needs to act.
  const quiet=g?.mode==='bongo' && !['writeBongo','voteBongo'].includes(g.phase);
  clock(g,quiet?()=>{}:sound);
}
function redraw(previous){
  $('#exit').hidden=false;
  const before=previous?.g?.phase, after=room.g?.phase;
  const changed=before!==after || (room.g?.mode==='bluff' && previous?.step!==room.step) ||
    (['who','dare','bongo'].includes(room.g?.mode) && previous?.g?.number!==room.g.number);
  if(changed){if(after)play(after);window.scrollTo(0,0)}
  if(dialog.open && dialog.dataset.kind && (changed || previous?.step!==room.step || previous?.host!==room.host))dialog.close();
  if(!changed && room.g?.mode==='radio' && refreshRadio(room,previous))return;
  if(!changed && room.g?.mode==='bongo' && refreshBongo(room,previous?.g)){
    const msg=root.querySelector(':scope > .message');
    const offline=!room.people.find(p=>p.id===room.host).online;
    if(offline && !msg)root.insertAdjacentHTML('afterbegin','<p class="message" aria-live="polite">Ведущий не в сети. '+(room.g.paused?'Ждём возвращения…':'Таймер продолжает идти.')+'</p>');
    if(!offline)msg?.remove();
    syncClock(room.g);
    return;
  }
  if(!changed && room.g?.mode==='dare'){
    // Keep the bidding pad in place while another player passes.
    if(after==='bidding' && previous.step===room.step && previous.g.bid===room.g.bid &&
       previous.g.passed.length<room.g.passed.length && !room.g.passed.includes(room.me)){
      refreshDareBoard(room);
      return;
    }
    if(after==='bidding' && previous.g.bid!==room.g.bid){
      sound(530+room.g.bid*20,.15);
      if(dialog.open && dialog.dataset.kind==='bidOptions'){
        for(const b of dialog.querySelectorAll('[data-amount]'))b.disabled=+b.dataset.amount<=room.g.bid;
        $('#bidHint').textContent='Сейчас лидирует ставка '+room.g.bid+'. Выбери число больше.';
      }
      if(dialog.open && dialog.dataset.kind==='confirm' && dialog.querySelector('[data-do="closeDare"]'))dialog.close();
    }
    if(['speaking','review'].includes(after) && previous.step===room.step &&
       previous.g.answers!==room.g.answers && room.people.every((p,i)=>p.online===previous.people[i].online)){
      refreshCounter(room);
      if(room.g.answers>previous.g.answers)sound(room.g.answers===room.g.bid?1108:550+room.g.answers*25,.08);
      return;
    }
  }
  // A vote arriving between pointerdown and pointerup mustn't replace the tapped card.
  if(!changed && ['nominate','runoff','verdict'].includes(after) && previous.step===room.step && !room.g.mine &&
    room.g.eligible.includes(room.me) && room.people.every((p,i)=>p.online===previous.people[i].online)){
    $('.whoLead .tag').textContent=room.g.voted.length+' из '+room.g.eligible.length;
    const tally=$('[data-do="askTally"]');
    if(tally)tally.disabled=!room.g.voted.length;
    return;
  }
  // Keep the live textarea (and the mobile keyboard) in place on other players' updates.
  if(!changed && after==='compose' && !room.g.mine && $('#lineText')){
    const next=document.createElement('template');
    next.innerHTML=renderRoom(room);
    for(const selector of ['.bluffFooter','.scores'])$(selector).replaceWith(next.content.querySelector(selector));
    root.querySelector(':scope > .message')?.remove();
    const banner=next.content.querySelector('.message');
    if(banner)root.prepend(banner);
    return;
  }
  // Other players can finish or disconnect while a wager or final answer is being typed.
  const field=!changed && root.querySelector('#amount, #text');
  const focused=field && document.activeElement===field;
  const first=$('#first')?.value;
  root.className='inside';
  root.innerHTML=renderRoom(room,first);
  if(changed && room.g?.mode==='radio')root.querySelector('.radioGame').classList.add('dealing');
  syncClock(room.g);
  if(room.g?.mode==='bongo'){
    // A presence update or a vote must never restart the reveal.
    const task=$('#bongoReply')?.dataset.task;
    const nextTask=task && !changed && previous?.g?.tasks?.find(t=>!t.lines)?.id!==task;
    if(!room.g.paused && (nextTask || (changed && (!room.g.clockMs || room.g.clockMs-room.g.remainingMs<850)))){
      root.querySelector('.bongoGame')?.classList.add('entering');
    }
    if(!changed && nextTask)window.scrollTo(0,0);
    const pending=read('bongoDraft',sessionStorage);
    if(pending && pending.key===$('#bongoReply')?.dataset.task){
      bongoFields().forEach((el,i)=>el.value=pending.lines[i]||'');
      countBongo();
    }else if(pending)store('bongoDraft',null,sessionStorage);
  }
  if(changed && room.g?.mode==='dare')root.querySelector('.darePrompt,.winner')?.classList.add('pop');
  if(changed && room.g?.mode==='who')root.querySelector('.whoQuestion,.winner')?.classList.add('pop');
  if(changed && room.g?.mode==='bluff')root.querySelector('.scenario, .winner')?.classList.add('pop');
  if($('#lineText')){
    const pending=read('reply',sessionStorage);
    if(pending?.key===replyKey())$('#lineText').value=pending.value;
    countLetters();
  }else store('reply',null,sessionStorage);
  if(field){
    const target=document.getElementById(field.id);
    if(!target)return;
    target.value=field.value;
    if(focused){
      target.focus({preventScroll:true});
      if(field.selectionStart!=null)target.setSelectionRange(field.selectionStart,field.selectionEnd);
    }
  }
}
const replyKey=()=>[room.code,room.me,room.step].join('/');
const bongoFields=()=>Array.from(root.querySelectorAll('#bongoReply [name="line"]'));
function countBongo(){
  if($('#bongoLetters'))$('#bongoLetters').textContent=$('#bongoText').value.length+' / 100';
}
function countLetters(){
  $('#letters').textContent=$('#lineText').value.length+' / 180';
}
function send(type,props={}){
  if(ws?.readyState!==1){toast('Ждём подключения к серверу');connect();return}
  ws.send(JSON.stringify({type,step:room?.step,...props}));
}
function clearSeat(forget=true){
  clock(null);
  store('bongoDraft',null,sessionStorage);
  if(forget && session?.token===remember()?.token)store('last',null);
  store('seat',null,sessionStorage);store('reply',null,sessionStorage);room=null;session=null;
  dialog.close();root.inert=false;$('#net').hidden=true;history.replaceState(null,'','/');draft.code='';invite=null;draft.mode='join';home();
}
function update(event){
  const m=JSON.parse(event.data);
  if(m.type==='error'){
    if(dialog.open)dialog.close();
    if(m.action==='resume')clearSeat();
    if(m.offerSpectator && !room)return confirmAction('Войти зрителем?',esc(m.message)+' Ты сможешь голосовать за шутки.','Войти зрителем','joinAudience');
    toast(m.message);return;
  }
  if(m.type==='removed'||m.type==='left'){clearSeat(m.type==='removed');return}
  if(m.type!=='state')return;
  const previous=room;
  room=m;
  draft.game=m.mode;
  updateTitle(m.mode);
  const me=m.people.find(p=>p.id===m.me);
  if(!previous){
    session={code:m.code,token:m.token,name:me.name};
    store('seat',session,sessionStorage);store('last',session);
    history.replaceState(null,'','/?room='+m.code);
    store('name',me.name);store('avatar',me.avatar);
  }
  $('#net').hidden=true;root.inert=false;
  redraw(previous);
}
function connect(){
  if(ws?.readyState===0||ws?.readyState===1)return;
  clearTimeout(reconnect);
  const channel=ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws');
  channel.onopen=()=>{
    wait=500;
    if(session)send('resume',session);
    else {$('#net').hidden=true;root.inert=false}
  };
  channel.onmessage=event=>{
    if(channel!==ws)return;
    clearTimeout(probeTimer);
    update(event);
  };
  channel.onclose=()=>{
    if(channel!==ws)return;
    $('#net').hidden=false;$('#net').textContent='Восстанавливаем соединение…';
    root.inert=!!room;
    reconnect=setTimeout(connect,wait);wait=Math.min(wait*1.6,5000);
  };
}
let probeTimer;
function checkConnection(){
  if(!room || ws?.readyState!==1)return connect();
  const channel=ws;
  clearTimeout(probeTimer);
  probeTimer=setTimeout(()=>{
    if(channel===ws){
      channel.close();connect();
    }
  },4000);
  send('ping');
}
window.addEventListener('online',checkConnection);
window.addEventListener('pageshow',connect);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkConnection()});
document.addEventListener('input',e=>{
  const field=e.target;
  if(field.name==='name')draft.name=field.value;
  if(field.name==='code')draft.code=field.value=field.value.replace(/\D/g,'').slice(0,6);
  if(field.name==='avatar')draft.avatar=+field.value;
  if(field.name==='line' && field.form?.id==='bongoReply'){
    countBongo();
    store('bongoDraft',{key:field.form.dataset.task,lines:bongoFields().map(el=>el.value)},sessionStorage);
  }
  if(field.id==='lineText'){
    countLetters();store('reply',{key:replyKey(),value:field.value},sessionStorage);
  }
});
document.addEventListener('change',e=>{
  if(['dareRounds','darePack'].includes(e.target.id)){
    send('dareSettings',{rounds:+$('#dareRounds').value,spicy:$('#darePack').value==='spicy'});
  }
  if(e.target.id==='bongoPace')send('bongoSettings',{long:e.target.value==='long'});
  if(e.target.id==='rounds')send('rounds',{count:+e.target.value});
  if(e.target.id==='disclosure')send('disclosure',{revealVotes:e.target.value==='open'});
  if(e.target.id==='whoPack')send('spicy',{spicy:e.target.value==='spicy'});
  if(e.target.id==='capacity'){
    if(+e.target.value < room.people.filter(p=>!p.spectator).length-1){
      toast('В комнате уже больше игроков');
      e.target.value=room.limit;
    }else send('limit',{limit:+e.target.value});
  }
});
document.addEventListener('submit',e=>{
  e.preventDefault();unlock();
  const data=Object.fromEntries(new FormData(e.target));
  if(e.target.getAttribute('id')==='enter'){
    if(!data.name.trim())return toast('Введи имя');
    if(draft.mode==='join'&&data.code.length!==6)return toast('В коде комнаты 6 цифр');
    send(draft.mode,{...data,avatar:+data.avatar,limit:draft.limit,mode:draft.game,spectator:data.spectator==='on'});
  }else if(e.target.id==='bongoReply'){
    const lines=bongoFields().map(el=>el.value.trim());
    if(!lines.every(Boolean))return toast('Заполни все строки ответа');
    send('answerBongo',{id:e.target.dataset.task,lines});
  }else if(e.target.getAttribute('id')==='start')send('start',{id:data.id});
  else if(e.target.getAttribute('id')==='line'){
    if(!data.text.trim())return toast('Напиши ответ');
    send('line',{text:data.text});
  }
  else if(e.target.getAttribute('id')==='submit')send('submit',{text:data.text});
  else if(e.target.getAttribute('id')==='fix'){send('score',{id:data.id,amount:+data.amount});dialog.close()}
  else send(e.target.id,{amount:+data.amount});
});
async function copy(text){
  try{await navigator.clipboard.writeText(text);toast('Скопировано!')}
  catch{modal('<h2>Скопируй вручную</h2><input readonly id="manual">');$('#manual').value=text;$('#manual').select()}
}
document.addEventListener('keydown',e=>{
  if(e.code==='Space' && !dialog.open && !e.repeat && $('[data-do="buzz"]:enabled') && !e.target.matches('button,input,textarea,select')){
    e.preventDefault();send('buzz');
  }
});
document.addEventListener('click',e=>{
  unlock();
  const b=e.target.closest('[data-do]');
  if(!b)return;
  const [a,id,arg]=b.dataset.do.split(':');
  if(a==='cancel'){dialog.close();return}
  if(dialog.open && dialog.contains(b))dialog.close();
  if(a==='rules'||a==='ruleTab'){
    const game=id||room?.mode||draft.game;
    const tabs='<div class="ruleTabs">'+Object.entries({quiz:'Своя игра',bluff:'Блеф',who:'Кто из нас?',dare:'Слабо?',bongo:'Бонгохлыст',radio:'Радиобанда'}).map(([k,name])=>btn('ruleTab:'+k,name,game===k?'accent':'')).join('')+'</div>';
    return modal(tabs+({quiz:rules,bluff:bluffRules,who:whoRules,dare:dareRules,bongo:bongoRules,radio:radioRules}[game]||rules)+btn('cancel','Понятно','primary large'),'rules');
  }
  if(a==='choose'){
    draft.game=id;
    updateTitle(id);
    draft.limit=seats(id,draft.limit);
    $('#lim').value=draft.limit;
    $('.intro').innerHTML=hero();
    $('.gamePicker').outerHTML=gamePicker(id,true,true);
    $('[data-do="choose:'+id+'"]').focus({preventScroll:true});
    return;
  }
  if(a==='sound'){muted=!muted;store('mute',muted);displaySound();unlock();sound(750);return}
  if(a==='return' && remember()){
    session=remember();
    if(ws?.readyState===1)send('resume',session);
    else connect();
    return;
  }
  if(a==='joinTab'||a==='createTab'){
    draft.mode=a==='joinTab'?'join':'create';home();return;
  }
  if(a==='less'||a==='more'){
    draft.limit=seats(draft.game,draft.limit+(a==='less'?-1:1));$('#lim').value=draft.limit;return;
  }
  if(a==='joinAudience')return send('join',{name:draft.name,code:draft.code,avatar:draft.avatar,spectator:true});
  if(!room)return;
  const p=room.people.find(x=>x.id===id);
  switch(a){
    case 'mode':if(id!==room.mode)send('mode',{mode:id});return;
    case 'quizPack':if(room.quizPack!==id)send(a,{pack:id});return;
    case 'radioGuide':return modal(radioGuide+btn('cancel','Понятно','primary large'),'rules');
    case 'signalRadio':
    case 'shiftRadio':return send(a,{value:Number(id)});
    case 'readyRadio':return send(a,{ready:!room.g.ready.includes(room.me)});
    case 'bongoRole':return send(a,{id,spectator:!p.spectator});
    case 'pickBongo':return send(a,{index:+id,bis:!!$('#bis')?.checked});
    case 'askSpare':return confirmAction('Взять запасную шутку?','Она сразу уйдёт на голосование. За неё получишь половину очков.','Взять запасную','spare:'+id);
    case 'spare':return send('answerBongo',{id,backup:true});
    case 'askNextBongo':return confirmAction(room.g.phase==='writeBongo'?'Закончить приём ответов?':'Закрыть голосование?',
      'Учтём только то, что уже отправили.','Закончить этап','nextBongo');
    case 'bidOptions':return modal(bidOptions(room.g),'bidOptions');
    case 'raiseDare':return send(a,{amount:+id});
    case 'closeDare':return send(a,{amount:room.g.bid});
    case 'countDare':return send(a,{delta:+id});
    case 'askCloseDare':return confirmAction('Закрыть торги?','Другие игроки ещё могут перебить ставку. Сейчас она равна '+room.g.bid+'.','Закрыть торги','closeDare');
    case 'askSkipDare':return confirmAction('Пропустить задание?','За этот раунд никто не получит и не потеряет очков.','Пропустить','skipDare');
    case 'askEndDare':return confirmAction('Закончить аукцион?','Покажем итоговую таблицу по сыгранным раундам.','Завершить','endDare');
    case 'judgeWho':return send(a,{believe:id==='yes'});
    case 'askTally':return confirmAction('Закрыть голосование?','Не все успели выбрать. Учтём только принятые голоса.','Показать итог','tally');
    case 'askSkipWho':return confirmAction('Пропустить вопрос?',room.g.number===room.g.count?'Голоса за этот вопрос не учитываем. Переходим к наградам.':'Голоса за этот вопрос не учитываем. Переходим к следующему.','Пропустить','skipWho');
    case 'askEndWho':return confirmAction('Раздать награды?','Учтём голоса за все сыгранные вопросы, включая этот.','Раздать награды','endWho');
    case 'askLobby':return confirmAction('Вернуться в комнату?','Игра закончится, счёт обнулится. Все останутся в комнате, и ты сможешь выбрать игру.','В комнату','backLobby');
    case 'askSkip':return confirmAction('Пропустить ситуацию?',room.g.number===room.g.count?'Последний раунд закроется без очков. Сразу покажем итоги.':'За этот раунд никто не получит очков. Все увидят следующую ситуацию.','Пропустить','skip');
    case 'askBallot':return confirmAction('Открыть голосование?','Не все отправили ответы. Те, кто не успел, смогут проголосовать.','Открыть','ballot');
    case 'askShow':return confirmAction('Раскрыть авторов?','Есть игроки, которые ещё не проголосовали. Учтём только принятые голоса.','Раскрыть','show');
    case 'askEnd':return confirmAction('Подвести итоги?','Оставшиеся ситуации пропустим. Победит тот, у кого сейчас больше очков.','Завершить','endBluff');
    case 'askGuess':{
      const option=room.g.options.find(o=>o.key===id);
      return confirmAction('Это ответ ведущего?','«'+esc(option.text)+'»','Голосую!','guess:'+id);
    }
    case 'guess':return send(a,{key:id});
    case 'exit':return confirmAction('Выйти из комнаты?',room.g||room.me===room.host?'С этого устройства можно будет вернуться в игру.':'Твоё место освободится для другого игрока.','Выйти','leave');
    case 'link':return copy(location.origin+'/?room='+room.code+(room.mode==='quiz'?'':'&game='+room.mode));
    case 'copy':return copy(room.code);
    case 'qr':return modal('<h2>Код '+room.code+'</h2><img class="qr" src="/qr/'+room.code+'?game='+room.mode+'" alt="QR-код комнаты">'+btn('link',icon('link')+'Скопировать ссылку','primary large'));
    case 'member':return modal('<h2>'+esc(p.name)+'</h2><div class="stack">'+
      (room.mode==='bongo'?btn('bongoRole:'+id,p.spectator?'Сделать игроком':'Перевести в зрители'):'')+
      btn('askTransfer:'+id,icon('crown')+'Назначить ведущим','',disabled(!p.online||p.spectator))+btn('askKick:'+id,'Удалить из комнаты','negative')+'</div>','member');
    case 'askKick':return confirmAction('Удалить игрока?',esc(p.name)+' покинет комнату.','Удалить','kick:'+id,'negative');
    case 'askTransfer':return confirmAction('Передать роль?',esc(p.name)+' получит управление игрой. Ты станешь игроком.','Передать','transfer:'+id);
    case 'manage':return modal(manage(room),'manage');
    case 'fix':return modal('<h2>Исправить счёт</h2><form id="fix" class="stack"><label>'+esc(p.name)+'<input type="number" name="amount" min="-100000" max="100000" value="'+p.score+'" required></label><input type="hidden" name="id" value="'+id+'"><button class="primary">Сохранить</button></form>','fix');
    case 'askAdvance':return confirmAction(room.g.round?'Перейти к финалу?':'Начать второй раунд?','Оставшиеся вопросы раунда будут пропущены.','Продолжить','advance');
    case 'askClose':return confirmAction('Раскрыть ответ?','Вопрос закроется без дополнительных баллов.','Раскрыть','close');
    case 'askWrite':return confirmAction('Завершить ставки?','Тем, кто не успел, будет назначена ставка 1 балл.','Открыть вопрос','write');
    case 'askJudge':return confirmAction('Закрыть приём ответов?','Кто не ответил, потеряет свою ставку.','Закрыть приём','judge');
    case 'askRestart':return confirmAction('Сыграть ещё раз?','Счёт обнулится. В комнате можно выбрать другую игру.','В комнату','restart');
    case 'grade':return send(a,{correct:id==='yes'});
    case 'mark':return send(a,{id,correct:arg==='yes'});
    case 'price':return send(a,{amount:+id});
    case 'pick':return send(a,{row:+id,col:+arg});
    case 'all':{
      const field=$('#amount');field.value=field.max;return;
    }
    default:send(a,{id});
  }
});
$('#exit').innerHTML=icon('exit');
$('#rules').innerHTML=icon('help')+'<span>Как играть</span>';
$('#rules').setAttribute('aria-label','Как играть');
displaySound();home();connect();
fetch('/config').then(r=>r.json()).then(data=>{
  pin=data.pin;
  if(!pin && !room)$('#enter [name="pin"]')?.closest('label')?.remove();
}).catch(()=>{});
