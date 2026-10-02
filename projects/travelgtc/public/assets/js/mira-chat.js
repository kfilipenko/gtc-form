import {createWaitingJokes} from '/assets/js/mira-waiting.js?v=1';
(()=>{
'use strict';const $=s=>document.querySelector(s),base='/api/travelgtc/voice-pilot/';let mode=false,busy=false,generation=0,controller,stream,recorder,interval,ctx,source;
let authenticated=false,ready=false,sessionReady=false,followAnswer=true;const state=t=>$('#state').textContent=t;
function error(t){$('#error').replaceChildren();if(t)render(t,$('#error'));$('#error').hidden=!t;}
function render(text,el){
 const parts=text.split(/(https:\/\/[^\s<>\)\]]+|\*\*[^*]+\*\*)/g);
 for(const part of parts){if(part.startsWith('https://')){const a=document.createElement('a');a.href=part;a.textContent=part;a.target='_blank';a.rel='noopener noreferrer';el.append(a);}else if(part.startsWith('**')&&part.endsWith('**')){const strong=document.createElement('strong');strong.textContent=part.slice(2,-2);el.append(strong);}else el.append(document.createTextNode(part));}
}
function feedback(el,answer){
 const box=document.createElement('div');box.className='answer-rating';box.setAttribute('aria-label','Оценить ответ Миры');let selected='';
 const note=document.createElement('span');note.className='rating-note';note.setAttribute('role','status');
 const field=document.createElement('textarea');field.placeholder='Комментарий по желанию';field.setAttribute('aria-label','Комментарий к ответу Миры');field.maxLength=500;field.hidden=true;
 const save=document.createElement('button');save.textContent='Сохранить комментарий';save.hidden=true;
 const buttons=[];let saving=false;
 async function send(rating){if(saving)return;saving=true;buttons.forEach(b=>b.disabled=true);save.disabled=true;
  try{await api('/api/travelgtc/v1/ai/chat/feedback',{rating,answer,comment:field.value});selected=rating;buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.rating===rating)));field.hidden=false;save.hidden=false;note.textContent='Спасибо, оценка сохранена.';}
  catch{note.textContent='Не удалось сохранить оценку. Попробуйте ещё раз.';}
  finally{saving=false;buttons.forEach(b=>b.disabled=false);save.disabled=false;}
 }
 for(const [rating,label,icon]of [['positive','Полезно','👍'],['negative','Не помогло','👎']]){const b=document.createElement('button');b.type='button';b.dataset.rating=rating;b.textContent=icon;b.title=label;b.setAttribute('aria-label',label);b.setAttribute('aria-pressed','false');b.onclick=()=>send(rating);buttons.push(b);box.append(b);}
 save.onclick=()=>send(selected);box.append(note,field,save);el.append(box);
}
function bubble(text,user=false,reveal=true){const el=document.createElement('div');el.className='bubble'+(user?' user':' bot');render(text,el);if(!user)feedback(el,text);$('#messages').append(el);if(reveal){if(user)$('#messages').scrollTop=$('#messages').scrollHeight;else if(followAnswer)requestAnimationFrame(()=>{const box=$('#messages');box.scrollTop+=el.getBoundingClientRect().top-box.getBoundingClientRect().top-12;const rect=el.getBoundingClientRect(),vv=window.visualViewport;const top=vv?.offsetTop||0,bottom=top+(vv?.height||innerHeight);if(rect.top<top||rect.top>bottom-100)window.scrollTo({top:window.scrollY+rect.top-top-12,behavior:'instant'});});}return el;}
async function ensureSession(){if(!ready)throw Error('Чат загружается. Попробуйте через секунду.');if(authenticated||sessionReady)return;
 await api('/api/travelgtc/v1/ai/chat/session',{});sessionReady=true;
}
async function api(path,data,signal){const res=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal});const j=await res.json();if(!res.ok||!j.ok)throw Error(j.error?.message|| (res.status===403?'Обновите страницу и повторите вопрос.':res.status===429?'Небольшая пауза: повторите через минуту.':'Сервис временно недоступен. Попробуйте снова.'));return j;}

const waiting=createWaitingJokes({context:()=>ctx,onStart:()=>state('Мира говорит'),onEnd:()=>state('Готовлю ответ…')});
async function unlock(){ctx??=new (window.AudioContext||window.webkitAudioContext)();if(ctx.state!=='running')await ctx.resume();}
function haltRecording(){clearInterval(interval);if(recorder?.state==='recording'){recorder.onstop=null;recorder.stop();}stream?.getTracks().forEach(t=>t.stop());}
function quiet(){if(source){source.onended=null;try{source.stop();}catch{}source=null;}document.body.classList.remove('speaking');}
function stop(){waiting.cancel();mode=false;$('#stop').hidden=true;generation++;controller?.abort();haltRecording();quiet();busy=false;$('#send').disabled=false;$('#record').setAttribute('aria-pressed','false');$('#record').setAttribute('aria-label','Включить голосовой режим');state('Готова слушать');}
async function speak(text,gen){state('Готовлю голосовой ответ…');let plain=text.replace(/https:\/\/\S+/g,'Ссылка в чате').replace(/[*_#`]/g,'');if(plain.length>1700)plain=plain.slice(0,1600)+'… Полный ответ — в чате.';const j=await api(base+'synthesize',{text:plain},controller.signal);if(gen!==generation)return;const bytes=Uint8Array.from(atob(j.audio),c=>c.charCodeAt(0));const buffer=await ctx.decodeAudioData(bytes.buffer);if(gen!==generation)return;await waiting.finish();if(gen!==generation)return;await unlock();return new Promise(resolve=>{source=ctx.createBufferSource();source.buffer=buffer;source.connect(ctx.destination);source.onended=()=>{source=null;document.body.classList.remove('speaking');resolve();};source.start();bubble(text);document.body.classList.add('speaking');state('Мира говорит');});}
async function ask(text){if(busy||!text.trim())return;try{await ensureSession();}catch(e){error(e.message);return;}haltRecording();quiet();error('');busy=true;followAnswer=true;const gen=++generation;controller=new AbortController();$('#send').disabled=true;bubble(text,true);$('#question').value='';state('Мира обдумывает ответ…');let answer;const useVoice=mode;try{if(useVoice)await unlock();if(useVoice)waiting.arm(text);const j=await api(authenticated?'/api/travelgtc/v1/account/ai/chat':'/api/travelgtc/v1/ai/chat',{question:text},controller.signal);answer=String(j.answer||'');if(gen!==generation)return;if(useVoice)await speak(answer,gen);else bubble(answer);}catch(e){waiting.cancel();if(gen===generation&&e.name!=='AbortError'){mode=false;$('#record').setAttribute('aria-pressed','false');if(answer){const b=document.createElement('button');b.textContent='Показать ответ текстом';b.onclick=()=>{bubble(answer);b.remove();};$('#messages').append(b);}error(e.message);state('Голос временно недоступен');}}finally{if(gen===generation){busy=false;$('#send').disabled=false;if(mode)listen();else state('Готова слушать');}}}
async function listen(){if(!mode||busy)return;const gen=generation;state('Слушаю…');try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});if(gen!==generation||!mode){stream.getTracks().forEach(t=>t.stop());return;}const analyser=ctx.createAnalyser();analyser.fftSize=1024;const input=ctx.createMediaStreamSource(stream);input.connect(analyser);const samples=new Float32Array(analyser.fftSize),chunks=[];let heard=false,lastVoice=Date.now(),start=Date.now(),voiced=0;recorder=new MediaRecorder(stream);recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onstop=async()=>{clearInterval(interval);input.disconnect();stream.getTracks().forEach(t=>t.stop());if(gen!==generation||!mode)return;if(!heard){listen();return;}busy=true;controller=new AbortController();state('Распознаю вопрос…');try{const bytes=new Uint8Array(await new Blob(chunks).arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));const j=await api(base+'transcribe',{audio:btoa(binary)},controller.signal);if(gen!==generation)return;busy=false;if(j.text?.trim())await ask(j.text.trim());else listen();}catch(e){if(gen===generation){stop();error(e.message);}}};recorder.start(250);interval=setInterval(()=>{analyser.getFloatTimeDomainData(samples);const rms=Math.sqrt(samples.reduce((s,x)=>s+x*x,0)/samples.length),now=Date.now();if(rms>0.018){voiced+=80;if(voiced>=240)heard=true;lastVoice=now;}if((heard&&now-lastVoice>1200)||now-start>30000){clearInterval(interval);if(recorder.state==='recording')recorder.stop();}},80);}catch{stop();error('Разрешите микрофон в браузере или напишите вопрос.');}}
$('#record').onclick=async()=>{if(mode){stop();return;}stop();error('');try{await unlock();await ensureSession();mode=true;$('#stop').hidden=false;$('#record').setAttribute('aria-pressed','true');$('#record').setAttribute('aria-label','Выключить голосовой режим');await listen();}catch(e){stop();error(e.message||'Голосовой режим недоступен в этом браузере.');}};
for(const event of ['wheel','touchmove'])window.addEventListener(event,()=>{if(busy)followAnswer=false;},{passive:true});
$('#send').onclick=()=>ask($('#question').value);$('#question').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();ask($('#question').value);}};$('#stop').onclick=stop;window.addEventListener('pagehide',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});

 document.querySelector('.compose')?.addEventListener('submit',e=>e.preventDefault());
 const prompts={travel:'Хочу путешествовать. Помогите разобраться в возможностях приложения.',community:'Хочу путешествовать в компании. Какие есть варианты?',partner:'Хочу путешествовать и зарабатывать. Как это работает?',guest:'Хочу посмотреть приложение. Помогите получить гостевой доступ.'};
 document.querySelectorAll('[data-topic]').forEach(b=>b.onclick=()=>{$('#question').value=prompts[b.dataset.topic];$('#question').focus();});
 document.querySelectorAll('[data-href]').forEach(b=>b.onclick=()=>location.assign(b.dataset.href));
 document.querySelector('.menu')?.addEventListener('click',e=>{const open=document.querySelector('.nav').classList.toggle('open');e.currentTarget.setAttribute('aria-expanded',String(open));});
 (async()=>{try{
  const auth=await fetch('/api/travelgtc/v1/auth/me',{credentials:'same-origin',cache:'no-store'});if(!auth.ok)throw Error('Не удалось проверить вход. Обновите страницу.');const a=await auth.json();authenticated=Boolean(a.authenticated);
  if(document.body.hasAttribute('data-protected-pilot')){
   const gate=await fetch('/api/travelgtc/v1/crm/content-review/pilot-20260922',{credentials:'same-origin',cache:'no-store'});if(!gate.ok)throw Error('Для закрытого теста нужен вход с правами команды TravelGTC.');
   $('#gate').hidden=true;$('#workspace').hidden=false;$('#sample').src='/api/travelgtc/v1/crm/content-review/pilot-20260922/files/test-travelgtc-mira-voice-20260924-v1--mira-voice-sample.mp4';
  }
  if(authenticated){if($('#logout')){$('#logout').hidden=false;$('#logout').onclick=async()=>{await api('/api/travelgtc/v1/auth/logout',{});location.reload();};}if($('#auth-link')){$('#auth-link').textContent=a.user?.displayName||'Мой аккаунт';$('#auth-link').href='/auth/';}if($('#crm-link'))$('#crm-link').hidden=!a.can_access_crm;}
  const r=await fetch(authenticated?'/api/travelgtc/v1/account/ai/chat/history':'/api/travelgtc/v1/ai/chat/history',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Не удалось загрузить историю. Обновите страницу.');const h=await r.json();
  if(h.messages?.length){$('#messages').replaceChildren();for(const m of h.messages)bubble(String(m.body),m.direction==='inbound',false);$('#messages').scrollTop=$('#messages').scrollHeight;}
  if(!authenticated){const access=await fetch('/api/travelgtc/v1/ai/voice/access',{credentials:'same-origin',cache:'no-store'});sessionReady=access.ok;}
  ready=true;
 }catch(e){error(e.message);if($('#gate-text')){$('#gate-text').textContent=e.message;$('#login').hidden=false;}}})();
})();
