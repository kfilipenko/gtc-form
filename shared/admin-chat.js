import {conversationHtml,messageText} from './conversation-format.js';
import {login,logout,requestPasswordReset} from './auth.js?v=20261019-session1';

const $=id=>document.getElementById(id);
let revision=0,user=null,chat=null,nextUser=null,query='',authorized=false;
let authVersion=0,loginPending=false;
let selected=new Set(),deleting=false;
function selection(){const boxes=[...$('chats').querySelectorAll('input[type=checkbox]')];$('selectedCount').textContent=`Выбрано: ${selected.size}`;$('selectAll').checked=boxes.length>0&&selected.size===boxes.length;$('selectAll').indeterminate=selected.size>0&&selected.size<boxes.length;$('selectAll').disabled=deleting||!boxes.length;$('deleteSelected').disabled=deleting||!selected.size;}
function resetSelection(){selected.clear();$('deleteDialog').close();selection();}
const icon=(button,name,label)=>{button.replaceChildren(globalThis.lucide.createElement(globalThis.lucide[name]));button.title=label;button.setAttribute('aria-label',label);};
icon($('eye'),'Eye','Показать пароль');
$('eye').onclick=()=>{const show=$('password').type==='password';$('password').type=show?'text':'password';icon($('eye'),show?'EyeOff':'Eye',show?'Скрыть пароль':'Показать пароль');};
function clear(){authVersion++;revision++;user=null;chat=null;authorized=false;$('workspace').hidden=true;$('login').hidden=false;$('users').replaceChildren();$('chats').replaceChildren();$('messages').replaceChildren();$('exportPreview').value='';$('identity').textContent='';$('exportDialog').close();resetSelection();}
async function api(path,options={}){
  const version=authVersion;
  const response=await fetch(`/api/chat/v1/admin${path}`,{...options,credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  if(version!==authVersion)throw new DOMException('Stale session','AbortError');
  if(!response.ok){if([401,403].includes(response.status))clear();throw Error(response.status===403?'Доступ разрешён только группе администраторов.':response.status===401?'Войдите в учётную запись.':'Не удалось загрузить данные. Повторите запрос.');}
  const data=await response.json();if(version!==authVersion)throw new DOMException('Stale session','AbortError');return data;
}
function report(error){if(error.name==='AbortError')return;const message=error.message||'Не удалось выполнить действие.';$('status').textContent=message;$('loginStatus').textContent=authorized?'':message;}
async function session(expected){const version=revision;const data=await api('/session');if(version!==revision)return;if(expected&&String(data.gtc_user_id)!==String(expected))throw Error('Не удалось переключить аккаунт. Повторите вход.');authorized=true;$('login').hidden=true;$('workspace').hidden=false;$('identity').textContent=`Администратор · ${data.gtc_user_id}`;$('status').textContent='';$('loginStatus').textContent='';await users(false);}
$('loginForm').onsubmit=async e=>{e.preventDefault();if(loginPending)return;loginPending=true;clear();$('signIn').disabled=true;report(Error('Вход...'));try{
  const result=await login($('email').value.trim(),$('password').value);
  if(result.error)throw Error('Не удалось войти. Проверьте e-mail и пароль.');$('password').value='';await session(result.gtc_user_id);
}catch(error){report(error);}finally{loginPending=false;$('signIn').disabled=false;}};
$('switchAccount').onclick=()=>{if(loginPending)return;clear();$('password').value='';$('email').focus();report(Error('Введите e-mail и пароль нужного аккаунта.'));};
$('logout').onclick=async()=>{if(loginPending)return;loginPending=true;clear();$('signIn').disabled=true;try{const result=await logout();report(Error(result.error?'Не удалось подтвердить выход на сервере. Повторите выход.':'Вы вышли из системы.'));}finally{loginPending=false;$('signIn').disabled=false;}};
function themeLabel(){const light=document.documentElement.dataset.theme==='light';icon($('themeToggle'),light?'Sun':'Moon',light?'Светлая тема. Включить тёмную':'Тёмная тема. Включить светлую');$('themeToggle').setAttribute('aria-pressed',String(light));}
$('themeToggle').onclick=()=>window.GTCChatTheme.set(document.documentElement.dataset.theme==='light'?'dark':'light');window.addEventListener('gtc:theme',themeLabel);themeLabel();
window.addEventListener('storage',event=>{if(event.key==='gtc.auth.changed'){clear();if(!loginPending)session().catch(report);}});
let recoveryPending=false,recoveryUntil=0;
try{recoveryUntil=Math.min(Number(sessionStorage.getItem('gtc.password-reset.retry-after'))||0,Date.now()+60000);}catch{}
function recoveryButton(){const seconds=Math.max(0,Math.ceil((recoveryUntil-Date.now())/1000));$('sendRecovery').disabled=recoveryPending||seconds>0;$('sendRecovery').textContent=recoveryPending?'Отправка...':seconds?`Повторить через ${seconds} с`:'Отправить ссылку';}
$('recoverAccess').onclick=()=>{$('recoveryEmail').value=$('email').value;$('recoveryStatus').textContent='';recoveryButton();$('recoveryDialog').showModal();$('recoveryEmail').focus();};
$('closeRecovery').onclick=()=>$('recoveryDialog').close();
setInterval(()=>{if($('recoveryDialog').open)recoveryButton();},1000);
$('recoveryForm').onsubmit=async e=>{e.preventDefault();if(recoveryPending||Date.now()<recoveryUntil)return;recoveryPending=true;recoveryButton();try{
  const result=await requestPasswordReset($('recoveryEmail').value.trim());if(result.error)throw Error('Не удалось отправить запрос. Повторите позже.');
  recoveryUntil=Date.now()+60000;try{sessionStorage.setItem('gtc.password-reset.retry-after',String(recoveryUntil));sessionStorage.setItem('gtc.password-reset.return','/chat/');}catch{}
  $('recoveryStatus').textContent='Запрос принят. Если адрес зарегистрирован, письмо отправлено. Проверьте почту и папку «Спам». Ссылка действует 60 минут. После смены пароля вернитесь на страницу администратора.';
}catch(error){$('recoveryStatus').textContent=error.message;}finally{recoveryPending=false;recoveryButton();}};
async function users(more){
  resetSelection();
  const version=++revision;if(!more){$('users').replaceChildren();nextUser=null;user=null;chat=null;$('conversation').hidden=true;$('messages').replaceChildren();$('chats').replaceChildren();}
  $('moreUsers').disabled=true;
  try{const params=new URLSearchParams({q:query});if(more&&nextUser)params.set('after',nextUser);const data=await api(`/users?${params}`);if(version!==revision||!authorized)return;
    for(const u of data.users){const row=document.createElement('tr');const cell=document.createElement('td'),select=document.createElement('button');select.type='button';select.textContent=u.name||'Без имени';select.onclick=()=>selectUser(u);cell.append(select);row.append(cell);
      for(const value of [u.email,u.gtc_user_id,u.email_verified?'Подтверждён':'Не подтверждён']){const td=document.createElement('td');td.textContent=value;row.append(td);}
      const dateCell=document.createElement('td'),date=new Date(u.registered_at??NaN);
      if(Number.isFinite(date.getTime())){const time=document.createElement('time');time.dateTime=date.toISOString();time.textContent=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jerusalem'}).format(date);time.title=date.toISOString();dateCell.append(time);}else dateCell.textContent='Неизвестно';
      row.append(dateCell);$('users').append(row);}
    nextUser=data.next_after;$('moreUsers').hidden=!nextUser;$('status').textContent=$('users').children.length?'':'Пользователи не найдены.';
  }catch(error){report(error);}finally{$('moreUsers').disabled=false;}
}
$('searchForm').onsubmit=e=>{e.preventDefault();query=$('query').value.trim();void users(false);};
$('allUsers').onclick=()=>{query='';$('query').value='';void users(false);};$('moreUsers').onclick=()=>void users(true);
$('directoryButton').onclick=()=>{$('query').focus();$('directory').scrollIntoView({block:'start'});};
async function pages(path,key,version){let before=null;const rows=[],seen=new Set();let bytes=0;for(let n=0;n<200;n++){
  const data=await api(path+(before?`?before=${encodeURIComponent(before)}`:''));if(version!==revision||!authorized)throw Error('Выбор изменён.');
  for(const row of data[key]){bytes+=JSON.stringify(row).length;if(bytes>8_000_000)throw Error('Диалог слишком большой для одной выгрузки.');rows.push(row);}
  if(!data.next_before)return rows;if(seen.has(data.next_before))throw Error('Ошибка последовательности страниц.');seen.add(data.next_before);before=data.next_before;
}throw Error('Превышен размер списка.');}
async function selectUser(u){const version=++revision;user=u;chat=null;$('conversation').hidden=false;$('selectedUser').textContent=`${u.name||u.email} · ${u.gtc_user_id}`;$('chats').replaceChildren();$('messages').replaceChildren();$('chatTitle').textContent='';exportButton.disabled=true;
  resetSelection();
  try{const rows=await pages(`/users/${u.gtc_user_id}/chats`,'chats',version);if(version!==revision)return;
    for(const c of rows){const row=document.createElement('div');row.className='chat-row';const check=document.createElement('input');check.type='checkbox';check.setAttribute('aria-label',`Выбрать чат: ${c.title||'Без названия'}`);check.onchange=()=>{if(check.checked&&selected.size>=100){check.checked=false;$('status').textContent='За один раз можно удалить до 100 чатов.';return;}if(check.checked)selected.add(c.chat_id);else selected.delete(c.chat_id);selection();};check.dataset.chatId=c.chat_id;const b=document.createElement('button');b.type='button';b.textContent=c.title||'Без названия';b.onclick=()=>selectChat(c,b);row.append(check,b);$('chats').append(row);}selection();$('status').textContent=rows.length?'':'У пользователя пока нет диалогов.';
  }catch(error){report(error);}}
async function selectChat(c,button){const version=++revision;chat=c;exportButton.disabled=true;$('messages').replaceChildren();$('chatTitle').textContent=c.title||'Диалог';$('chats').querySelectorAll('button').forEach(b=>b.setAttribute('aria-current',String(b===button)));
  try{const rows=await pages(`/users/${user.gtc_user_id}/chats/${c.chat_id}/messages`,'messages',version);if(version!==revision)return;
    rows.sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))||a.message_id.localeCompare(b.message_id));
    for(const m of rows){const section=document.createElement('section');section.className='message';const meta=document.createElement('p');meta.className='meta';meta.textContent=`${m.role==='user'?'Пользователь':'Агент'} · ${m.created_at||''}${m.request_state?' · '+m.request_state:''}`;
      const body=document.createElement(m.role==='user'||m.search_display?'pre':'div');if(m.role==='user'||m.search_display)body.textContent=messageText(m);else body.innerHTML=conversationHtml(m.content);section.append(meta,body);$('messages').append(section);}
    exportButton.disabled=false;$('status').textContent='';
  }catch(error){report(error);}}
const exportButton=document.createElement('button');exportButton.type='button';exportButton.disabled=true;icon(exportButton,'Download','Экспорт JSONL');$('exportControls').append(exportButton);
icon($('deleteSelected'),'Trash2','Удалить выбранные чаты');
$('selectAll').onchange=()=>{const checked=$('selectAll').checked;selected.clear();for(const box of $('chats').querySelectorAll('input[type=checkbox]')){box.checked=checked&&selected.size<100;if(box.checked)selected.add(box.dataset.chatId);}selection();if(checked&&$('chats').children.length>100)$('status').textContent='Выбраны первые 100 чатов. Остальные можно удалить следующей группой.';};
$('deleteSelected').onclick=()=>{if(!user||!selected.size||deleting)return;$('deleteSummary').textContent=`Пользователь: ${user.email} (${user.gtc_user_id}). Чатов: ${selected.size}.`;$('deleteError').textContent='';$('deleteDialog').showModal();$('cancelDelete').focus();};
$('cancelDelete').onclick=()=>$('deleteDialog').close();
$('deleteDialog').addEventListener('cancel',e=>{if(deleting)e.preventDefault();});
$('confirmDelete').onclick=async()=>{if(deleting||!user||!selected.size)return;const target=user,ids=[...selected];deleting=true;$('confirmDelete').disabled=true;$('cancelDelete').disabled=true;selection();try{
  const result=await api(`/users/${target.gtc_user_id}/chats/delete`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_ids:ids})});
  $('deleteDialog').close();if(authorized&&user===target){await selectUser(target);$('status').textContent=`Удалено чатов: ${result.deleted}.`;}
}catch(error){$('deleteError').textContent='Не удалось подтвердить удаление. Обновите список перед повторной попыткой.';report(error);}finally{deleting=false;$('confirmDelete').disabled=false;$('cancelDelete').disabled=false;selection();}};
exportButton.onclick=async()=>{if(!user||!chat)return;const version=revision;exportButton.disabled=true;try{
  const rows=await pages(`/users/${user.gtc_user_id}/chats/${chat.chat_id}/export`,'messages',version);if(version!==revision)return;
  rows.sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))||a.message_id.localeCompare(b.message_id));
  $('exportPreview').value=rows.map(m=>JSON.stringify({purpose:'quality_review',training_approved:false,role:m.role,content:messageText(m),created_at:m.created_at,source:m.search_display?'bing':'dialogue',request_state:m.request_state??null})).join('\n');$('exportDialog').showModal();
}catch(error){report(error);}finally{exportButton.disabled=!chat||!authorized;}};
$('cancelExport').onclick=()=>$('exportDialog').close();$('exportDialog').onclose=()=>{$('exportPreview').value='';};
$('saveExport').onclick=()=>{try{const lines=$('exportPreview').value.split('\n').filter(s=>s.trim());for(const line of lines){const row=JSON.parse(line);if(row.training_approved!==false||row.purpose!=='quality_review')throw Error();}
  const url=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'application/x-ndjson;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='gtc-chat-review.jsonl';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);$('exportDialog').close();
}catch{$('status').textContent='Проверьте формат JSONL и метку назначения выгрузки.';}};
document.addEventListener('visibilitychange',()=>{if(document.hidden){$('exportDialog').close();}else if(authorized)api('/session').catch(report);});
session().catch(report);
