import { startRadio, actRadio, viewRadio } from './radio.js';
import http from 'node:http';
import fs from 'node:fs';
import { join, extname } from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { start, act, view, hasQuizPack } from './game.js';
import { startBluff, actBluff, viewBluff } from './bluff.js';
import { startWho, actWho, viewWho, tickWho, presenceWho, migrateWho } from './who.js';
import { startDare, actDare, viewDare, tickDare, presenceDare } from './dare.js';
import { startBongo, actBongo, viewBongo, tickBongo } from './bongo.js';
import { gunzipSync } from 'node:zlib';

function loadSituations() {
  const blob=process.env.BLUFF_PACK;
  if (!blob && process.env.NODE_ENV!=='production') {
    return Array.from({length:50},(_,i)=>'Ситуация '+(i+1)+'. Что бы я сказал?');
  }
  try {
    const list=JSON.parse(gunzipSync(Buffer.from(blob,'base64'),{maxOutputLength:128*1024}).toString('utf8'));
    if(Array.isArray(list) && list.length===50 && new Set(list.map(s=>s.trim())).size===50 &&
      list.every(s=>typeof s==='string' && s.trim() && s.length<=300))return list;
  }catch{}
  throw new Error('BLUFF_PACK must contain 50 distinct prompts');
}
const prompts=loadSituations();
function loadWhoQuestions(key) {
  const blob=process.env[key];
  if(!blob && process.env.NODE_ENV!=='production'){
    return Array.from({length:100},(_,i)=>({q:'Кто из нас? Вопрос '+(i+1),cat:i%4}));
  }
  try{
    const list=JSON.parse(gunzipSync(Buffer.from(blob,'base64'),{maxOutputLength:128*1024}).toString('utf8'));
    if(Array.isArray(list) && list.length===100 &&
      list.every(item=>typeof item.q==='string' && item.q.trim() && item.q.length<=150) &&
      new Set(list.map(item=>item.q.trim())).size===100 &&
      [0,1,2,3].every(cat=>list.filter(item=>item.cat===cat).length===25))return list;
  }catch{}
  throw new Error(key+' must have 100 unique questions in four groups of 25');
}
const whoQuestions=loadWhoQuestions('WHO_PACK');
const spicyQuestions=loadWhoQuestions('SPICY_PACK');
function loadDares(){
  const blob=process.env.DARE_PACK;
  if(!blob && process.env.NODE_ENV!=='production'){
    const sample=label=>Array.from({length:60},(_,i)=>label+' · Назови числа больше '+(i+1));
    return {classic:sample('А'),spicy:sample('Б')};
  }
  try{
    const pack=JSON.parse(gunzipSync(Buffer.from(blob,'base64'),{maxOutputLength:128*1024}).toString('utf8'));
    const sets=[pack.classic,pack.spicy];
    if(sets.every(set=>Array.isArray(set) && set.length===60) &&
      sets.flat().every(s=>typeof s==='string' && s.trim() && s.length<=150) &&
      new Set(sets.flat().map(s=>s.trim().toLowerCase())).size===120)return pack;
  }catch{}
  throw new Error('DARE_PACK must contain two sets of 60 unique challenges');
}
const challenges=loadDares();
const games=['quiz','bluff','who','dare','bongo','radio'];
const maxGuests=mode=>mode==='radio'?5:mode==='bongo'?7:12;
const playersIn=r=>r.people.filter(p=>!p.spectator).length;
function configureSeats(r){
  // Guest capacity in the other games includes everyone. Keep the whole
  // group together when the host changes games.
  if(r.mode==='bongo'){
    r.limit=Math.min(7,r.limit);
    const guests=r.people.filter(p=>p.id!==r.host);
    guests.forEach((p,i)=>p.spectator=i>=r.limit);
  }else{
    for(const p of r.people)delete p.spectator;
    const max=maxGuests(r.mode);
    check(r.people.length<=max+1,'В «Радиобанде» могут играть до 6 человек вместе с ведущим.');
    r.limit=Math.min(max,Math.max(r.limit,r.people.length-1));
  }
}
const views={quiz:view,bluff:viewBluff,who:viewWho,dare:viewDare,bongo:viewBongo,radio:viewRadio};
const timed={
  bongo:{tick:tickBongo,act:actBongo,parallel:['answerBongo','pickBongo']},
  dare:{tick:tickDare,act:actDare,parallel:['raiseDare','passDare','countDare']},
  who:{tick:tickWho,act:actWho,parallel:['nominate','judgeWho']}
};
function updatePresence(r){
  if(r.g?.mode==='dare')return presenceDare(r);
  if(r.g?.mode==='who')return presenceWho(r);
  return false;
}
const minGuests=mode=>mode==='quiz'||mode==='radio'?1:2;

const { PORT=3000, HOST_PIN='', DATA_DIR='data', PUBLIC_ORIGIN='' }=process.env;
if(process.env.NODE_ENV==='production'&&!HOST_PIN){
  throw new Error('Задайте HOST_PIN для создания комнат перед публикацией.');
}
const dir=DATA_DIR, rooms=new Map(), live=new Set();
fs.mkdirSync(dir,{recursive:true, mode:0o700});
const ttl=48*3600*1000;
const file=code=>join(dir,code+'.json');
for (const name of fs.readdirSync(dir).filter(n=>/^\d{6}\.json$/.test(n))) {
  const r=JSON.parse(fs.readFileSync(join(dir,name)));
  r.mode??='quiz'; r.count??=10; r.revealVotes??=false; r.spicy??=false;
  r.dareRounds??=10; r.dareSpicy??=true;
  delete r.bongoPack;
  if(!hasQuizPack(r.quizPack))r.quizPack='personal';
  r.bongoLong??=false;
  r.people.forEach(p=>p.online=false);
  if(r.g?.mode==='who')migrateWho(r);
  if(r.g?.mode==='dare' && presenceDare(r))r.step++;
  rooms.set(r.code,r);
}
function cleanup(){
  for(const [code,r] of rooms) if(Date.now()-r.time>ttl && !r.people.some(p=>p.online)) {
    fs.rmSync(file(code),{force:true});
    rooms.delete(code);
  }
}
cleanup();
setInterval(cleanup,3600000).unref();
function save(r) {
  r.time=Date.now();
  const path=file(r.code);
  fs.writeFileSync(path+'.new',JSON.stringify(r),{mode:0o600});
  fs.renameSync(path+'.new',path);
  rooms.set(r.code,r);
}

const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.woff2':'font/woff2'};
const assets=new Map(fs.readdirSync('public').filter(n=>mime[extname(n)]).map(n=>['/'+n,fs.readFileSync('public/'+n)]));
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Robots-Tag','noindex');
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'"+(process.env.CODEX_PREVIEW_HOST?'':"; frame-ancestors 'self'"));
  res.setHeader('Cache-Control','no-store');
  const path=req.url.split('?')[0];
  const send=(type,body)=>{res.writeHead(200,{'Content-Type':type});res.end(body)};
  if(path==='/config') return send('application/json',JSON.stringify({pin:!!HOST_PIN,games,situations:prompts.length,
    whoQuestions:whoQuestions.length,spicyQuestions:spicyQuestions.length,dares:challenges.classic.length+challenges.spicy.length}));
  const qr=/^\/qr\/(\d{6})$/.exec(path);
  if(qr){
    try {
      const proto=req.headers['x-forwarded-proto']?.split(',')[0]==='https' || req.headers.referer?.startsWith('https:') ? 'https':'http';
      const origin=PUBLIC_ORIGIN||(process.env.CODEX_PREVIEW_HOST?'https://'+process.env.CODEX_PREVIEW_HOST:proto+'://'+req.headers.host);
      const mode=new URL(req.url,origin).searchParams.get('game');
      const suffix=games.includes(mode) && mode!=='quiz'?'&game='+mode:'';
      return send(mime['.svg'],await QRCode.toString(new URL('/?room='+qr[1]+suffix,origin).href,{type:'svg',margin:2}));
    }catch{}
  }
  const key=path==='/'?'/index.html':path;
  if(assets.has(key)) return send(mime[extname(key)],process.env.DEV ? fs.readFileSync('public'+key) : assets.get(key));
  res.writeHead(404);res.end();
});

const wss=new WebSocketServer({server,path:'/ws',maxPayload:4096,verifyClient:({origin,req})=>{
  if(!origin || (process.env.CODEX_PREVIEW_HOST && origin==='https://'+process.env.CODEX_PREVIEW_HOST)) return true;
  try {return PUBLIC_ORIGIN? origin===new URL(PUBLIC_ORIGIN).origin : new URL(origin).host===req.headers.host}
  catch{return false}
}});
const uid=()=>randomBytes(8).toString('hex');
function check(ok,message='Действие недоступно'){if(!ok) throw new Error(message)}
function offerAudience(message){
  throw Object.assign(new Error(message+' Можно войти зрителем.'),{offerSpectator:true});
}
function send(ws,data){if(ws.readyState===1) ws.send(JSON.stringify(data))}
function broadcast(r){
  const hideScores=r.g?.mode==='bongo' && r.g.phase!=='finished';
  const people=r.people.map(({token,...p})=>{
    if(hideScores)delete p.score;
    return p;
  });
  for(const ws of live){
    if(ws.code!==r.code)continue;
    const person=r.people.find(p=>p.id===ws.id);
    if(!person){
      send(ws,{type:'removed'});
      ws.code=null;ws.id=null;
      continue;
    }
    send(ws,{type:'state',code:r.code,host:r.host,me:ws.id,token:person.token,step:r.step,limit:r.limit,
      mode:r.mode,count:r.count,revealVotes:r.revealVotes,spicy:r.spicy,people,
      dareRounds:r.dareRounds,dareSpicy:r.dareSpicy,
      quizPack:r.mode==='quiz'?r.quizPack:undefined,bongoLong:r.bongoLong,
      g:r.g && views[r.mode](r,ws.id),
      undo:ws.id===r.host && !!r.undo});
  }
}
const misses=new Map();
setInterval(()=>misses.clear(),60000).unref();
const attempted=new Map();
setInterval(()=>attempted.clear(),60000).unref();
function enter(ws,msg){
  const creating=msg.type==='create';
  if(msg.type==='join')check((misses.get(ws.ip)||0)<40,'Слишком много попыток. Подождите минуту.');
  let r,p;
  if(creating) {
    const attempts=attempted.get(ws.ip)||0;
    check(attempts<16,'Слишком много попыток. Подождите минуту.');
    attempted.set(ws.ip,attempts+1);
    check(!HOST_PIN || HOST_PIN===msg.pin,'Неверный пароль ведущего');
    check(rooms.size<500,'Слишком много комнат на сервере');
    let code;
    do {code=String(randomInt(100000,1000000))} while(rooms.has(code));
    const limit=msg.limit??8;
    check(Number.isInteger(limit)&&limit>=1&&limit<=12,'Выберите от 1 до 12 игроков');
    const mode=games.includes(msg.mode)?msg.mode:'quiz';
    r={code,people:[],limit:Math.max(minGuests(mode),limit),step:0,g:null,host:null,mode,
      count:10,revealVotes:false,spicy:true,dareRounds:10,dareSpicy:true,quizPack:'personal',bongoLong:false};
    configureSeats(r);
  } else {
    if(typeof msg.code!=='string' || !rooms.has(msg.code)){
      misses.set(ws.ip,(misses.get(ws.ip)||0)+1);
      check(false,'Комната не найдена. Проверьте код.');
    }
    r=structuredClone(rooms.get(msg.code));
  }
  if(msg.type==='resume'){
    p=r.people.find(x=>x.token===msg.token);
    check(p,'Место больше не доступно. Войдите заново.');
    p.online=true;
    if(r.g?.mode==='dare' && presenceDare(r))r.step++;
  } else {
    check(creating || msg.type==='join','Войдите в комнату');
    const bongo=r.mode==='bongo';
    const spectator=!creating && bongo && msg.spectator===true;
    if(r.g && bongo && !spectator)offerAudience('Игра уже началась.');
    check(!r.g || spectator,'Игра уже началась. Вернитесь с прежнего устройства.');
    const name=typeof msg.name==='string'? msg.name.replace(/[\p{C}]/gu,'').replace(/\s+/gu,' ').trim():'';
    check(name && name.length<=20,'Укажите имя до 20 символов');
    check(!r.people.some(x=>x.name.toLowerCase()===name.toLowerCase()),'Это имя уже занято');
    check(!msg.spectator || spectator,'В этой игре нет зрителей. Войдите игроком.');
    check(r.people.length<=12,'Все места в комнате заняты.');
    if(!spectator && playersIn(r)>r.limit){
      if(bongo)offerAudience('Места игроков заняты.');
      check(false,'Нет свободных мест. Попросите ведущего изменить лимит.');
    }
    p={name,id:uid(),avatar:Number.isInteger(msg.avatar)&&msg.avatar>=0&&msg.avatar<8?msg.avatar:0,token:randomBytes(28).toString('hex'),score:0,online:true};
    if(bongo)p.spectator=spectator;
    r.people.push(p);
    if(creating)r.host=p.id;
  }
  save(r);
  ws.code=r.code;ws.id=p.id;
  broadcast(r);
}
function apply(ws,m){
  const id=ws.id;
  const r=structuredClone(rooms.get(ws.code));
  const host=r.host===id, target=r.people.find(p=>p.id===m.id && p.id!==r.host);
  check(r.people.some(p=>p.id===id));
  if(m.type==='leave'){
    if(!r.g && !host)r.people=r.people.filter(p=>p.id!==id);
    else {
      send(ws,{type:'left'});
      ws.code=null;ws.id=null;
      r.people.find(p=>p.id===id).online=[...live].some(c=>c.id===id);
    }
    if(updatePresence(r))r.step++;
    save(r);broadcast(r);return;
  }
  check(m.step===r.step, m.type==='buzz'?'Вас опередили':'Ход уже изменился');
  if(!r.g){
    check(host || (m.type==='bongoRole' && m.id===id));
    switch(m.type){
      case 'bongoRole':
        check(r.mode==='bongo' && target && typeof m.spectator==='boolean');
        if(!m.spectator && target.spectator)check(playersIn(r)<=r.limit,'Все места игроков заняты.');
        target.spectator=m.spectator;
        break;
      case 'quizPack':
        check(r.mode==='quiz' && hasQuizPack(m.pack),'Выберите набор для викторины.');
        r.quizPack=m.pack;
        break;
      case 'bongoSettings':
        check(r.mode==='bongo' && m.pack===undefined && typeof m.long==='boolean');
        r.bongoLong=m.long;
        break;
      case 'mode':
        check(games.includes(m.mode));
        if(m.mode===r.mode)break;
        r.mode=m.mode;
        r.limit=Math.max(minGuests(r.mode),r.limit);
        configureSeats(r);
        break;
      case 'disclosure':
        check(r.mode==='who' && typeof m.revealVotes==='boolean');
        r.revealVotes=m.revealVotes;
        break;
      case 'spicy':
        check(r.mode==='who' && typeof m.spicy==='boolean');
        r.spicy=m.spicy;
        break;
      case 'rounds':
        check(r.mode==='bluff' && [5,10,15,25,50].includes(m.count));
        r.count=m.count;
        break;
      case 'dareSettings':
        check(r.mode==='dare' && [5,10,15].includes(m.rounds) && typeof m.spicy==='boolean');
        r.dareRounds=m.rounds;
        r.dareSpicy=m.spicy;
        break;
      case 'start':
        if(r.mode==='radio')startRadio(r);
        else if(r.mode==='bongo')startBongo(r);
        else if(r.mode==='dare')startDare(r,r.dareSpicy?challenges.spicy:challenges.classic);
        else if(r.mode==='who')startWho(r,r.spicy?spicyQuestions:whoQuestions);
        else if(r.mode==='bluff')startBluff(r,r.count,prompts);
        else start(r,m.id);
        break;
      case 'transfer':check(target?.online && !target.spectator);r.host=m.id;break;
      case 'kick':check(target);r.people=r.people.filter(x=>x!==target);break;
      case 'limit':check(Number.isInteger(m.limit)&&m.limit>=minGuests(r.mode)&&m.limit<=maxGuests(r.mode)&&m.limit>=playersIn(r)-1,'Проверьте количество мест');r.limit=m.limit;break;
      default:check(false);
    }
    r.step++;
  } else if(m.type==='restart'||m.type==='backLobby'){
    check(host && (m.type==='backLobby'||r.g.phase==='finished'));
    r.g=null;r.undo=null;r.step++;r.people.forEach(p=>p.score=0);
  } else if(timed[r.mode]){
    const now=Date.now(), phase=r.g.phase, game=timed[r.mode];
    // Close timed stages at the deadline, even between timer ticks.
    if(game.tick(r,now))r.step++;
    else {
      game.act(r,id,m,now);
      if(r.g.phase!==phase || !game.parallel.includes(m.type))r.step++;
    }
  } else if(r.mode==='radio'){
    const phase=r.g.phase;
    actRadio(r,id,m);
    // Signals and confirmations run in parallel. A swap invalidates every
    // confirmation in flight against the old order.
    if(r.g.phase!==phase || m.type==='swapRadio')r.step++;
  } else if(r.mode==='bluff'){
    actBluff(r,id,m);
    if(!['line','guess'].includes(m.type))r.step++;
  } else if(m.type==='undo'){
    check(host && r.undo);
    r.g=r.undo.g;
    for(const p of r.people)p.score=r.undo.scores[p.id];
    r.undo=null;r.step++;
  } else {
    const before=r.g;
    const snapshot={g:structuredClone(before),scores:Object.fromEntries(r.people.map(p=>[p.id,p.score]))};
    if(m.type==='score'){
      check(host && target && !before.final && Number.isInteger(m.amount) && Math.abs(m.amount)<=100000,'Проверьте счёт игрока');
      target.score=m.amount;
    } else act(r,id,m);
    // Keep a simultaneous window for bids, independent final entries and judging.
    if(!['bid','pass','bet','submit','mark'].includes(m.type))r.step++;
    r.undo=host && ['score','grade','advance','turn','close','award'].includes(m.type) ? snapshot : null;
  }
  save(r);broadcast(r);
}
wss.on('connection',(ws,req)=>{
  live.add(ws);ws.ip=req.socket.remoteAddress;
  ws.alive=true;ws.on('pong',()=>ws.alive=true);
  let count=0,since=Date.now();
  ws.on('message',raw=>{
    if(Date.now()-since>=1000){count=0;since=Date.now()}
    if(++count>40)return ws.terminate();
    let m;
    try{
      m=JSON.parse(raw);
      check(m && typeof m.type==='string');
      if(m.type==='ping')return send(ws,{type:'pong'});
      if(!ws.id)enter(ws,m);
      else apply(ws,m);
    }catch(err){
      const internal=err.code||!(err.constructor===Error);
      if(internal)console.error(err);
      send(ws,{type:'error',action:m?.type,offerSpectator:err.offerSpectator,message:internal?'Не удалось выполнить действие':err.message});
    }
  });
  ws.on('error',()=>ws.terminate());
  ws.on('close',()=>{
    live.delete(ws);
    if(!ws.code||[...live].some(c=>c.id===ws.id))return;
    const r=rooms.get(ws.code),p=r?.people.find(p=>p.id===ws.id);
    if(p){
      p.online=false;r.time=Date.now();
      if(updatePresence(r)){r.step++;save(r)}
      broadcast(r);
    }
  });
});
setInterval(()=>{
  for(const ws of live){
    if(!ws.alive)ws.terminate();
    else {ws.alive=false; ws.ping()}
  }
},15000).unref();
// One server clock controls all deadlines, even with sleeping tabs.
setInterval(()=>{
  const now=Date.now();
  for(const r of rooms.values()){
    if(r.g && timed[r.mode]?.tick(r,now)){
      r.step++;
      save(r);broadcast(r);
    }
  }
},100).unref();
server.listen(Number(PORT),'0.0.0.0',()=>console.log('Жми! • '+PORT));
