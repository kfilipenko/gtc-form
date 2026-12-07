import { iconButton } from './conversation-actions.js';
import { messageText } from './conversation-format.js';

const ru = navigator.language.startsWith('ru');
const t = ru ? {
  share:'Поделиться', title:'Снимок диалога', warning:'Любой получивший ссылку сможет прочитать выбранный текст. Уберите личные сведения перед публикацией. Отзыв ссылки не удалит уже сделанные копии.',
  create:'Создать ссылку', close:'Закрыть', day:'24 часа', week:'7 дней', revoke:'Отозвать', revoked:'Отозвана',
  error:'Не удалось подтвердить действие. Обновите список перед повторной публикацией.', refresh:'Обновить ссылки', empty:'Нет активных ссылок', copied:'Ссылка скопирована', copy:'Копировать ссылку',
} : {share:'Share',title:'Conversation snapshot',warning:'Anyone with the link can read the selected text. Remove personal information before publishing. Revoking a link cannot remove copies already made.',
  create:'Create link',close:'Close',day:'24 hours',week:'7 days',revoke:'Revoke',revoked:'Revoked',error:'Action not confirmed. Refresh the list before publishing again.',refresh:'Refresh links',empty:'No active links',copied:'Link copied',copy:'Copy link'};

async function request(path, body) {
  const r = await fetch(`/api/chat/v1${path}`, { method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : {'Content-Type':'application/json','X-GTC-Chat-Request':'1'},
    ...(body === undefined ? {} : {body:JSON.stringify(body)}), credentials:'same-origin', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(15000) });
  if (!r.ok) throw Error('sharing_unavailable');
  return r.json();
}

export function createConversationSharing({container,load,available,identity}) {
  const trigger=iconButton('Share2',t.share); container.insertBefore(trigger,container.lastChild);
  const dialog=document.createElement('dialog'); dialog.className='conversation-share-dialog';
  const title=document.createElement('h2'); title.textContent=t.title;title.id='conversationShareTitle';dialog.setAttribute('aria-labelledby',title.id);
  const warning=document.createElement('p'); warning.textContent=t.warning;
  const preview=document.createElement('div'); preview.className='conversation-share-preview';
  const expiry=document.createElement('select'); expiry.setAttribute('aria-label',ru?'Срок ссылки':'Link expiry');
  for(const[value,text]of[[86400,t.day],[604800,t.week]]){const o=document.createElement('option');o.value=value;o.textContent=text;expiry.appendChild(o);}
  const create=document.createElement('button');create.type='button';create.textContent=t.create;
  const close=document.createElement('button');close.type='button';close.textContent=t.close;
  const refresh=document.createElement('button');refresh.type='button';refresh.textContent=t.refresh;
  const status=document.createElement('p');status.setAttribute('role','status');
  const link=document.createElement('a');link.target='_blank';link.rel='noopener noreferrer';link.hidden=true;
  const copy=iconButton('Copy',t.copy);copy.hidden=true;
  const list=document.createElement('div');
  const footer=document.createElement('div');footer.className='conversation-share-footer';footer.append(expiry,create,refresh,close);
  dialog.append(title,warning,preview,footer,status,link,copy,list);document.body.appendChild(dialog);
  let snapshot,owner,entries=[],busy=false,uncertain=false;
  const current=()=>owner===identity()&&snapshot?.chat_id;
  function clear(){snapshot=null;owner=null;entries=[];preview.replaceChildren();list.replaceChildren();link.hidden=true;link.removeAttribute('href');link.textContent='';copy.hidden=true;status.textContent='';}
  function controls(){create.disabled=busy||uncertain||!entries.some(e=>e.check.checked);refresh.disabled=busy;}
  async function refreshLinks(){
    const data=await request(`/chats/${snapshot.chat_id}/shares`);if(!current())throw Error();
    list.replaceChildren();
    for(const item of data.shares){
      const row=document.createElement('p');
      const date=document.createElement('span');date.textContent=`${item.created_at} / ${item.expires_at} `;
      const revoke=document.createElement('button');revoke.type='button';revoke.textContent=item.revoked_at?t.revoked:t.revoke;revoke.disabled=Boolean(item.revoked_at);
      revoke.addEventListener('click',async()=>{revoke.disabled=true;try{await request(`/shares/${item.share_id}/revoke`,{});if(!current())return;revoke.textContent=t.revoked;link.hidden=true;copy.hidden=true;}catch{status.textContent=t.error;revoke.disabled=false;}});
      row.append(date,revoke);list.appendChild(row);
    }
    if(!data.shares.length)list.textContent=t.empty;
    uncertain=false;controls();
  }
  trigger.addEventListener('click',async()=>{
    if(!available()||busy)return;clear();owner=identity();busy=true;uncertain=false;dialog.showModal();controls();
    try{
      snapshot=await load();if(!current())throw Error();
      entries=snapshot.messages.map(m=>{
        const section=document.createElement('section'),label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=true;
        label.append(check,document.createTextNode(m.role==='user'?'User':'GTC Agent'));check.addEventListener('change',controls);
        const text=document.createElement('textarea');text.value=m.search_display?messageText(m):m.content;text.readOnly=Boolean(m.search_display);text.setAttribute('aria-label',`${m.role} ${m.created_at??''}`);
        section.append(label,text);preview.appendChild(section);return {m,check,text};
      });await refreshLinks();
    }catch{status.textContent=t.error;uncertain=true;}finally{busy=false;controls();}
  });
  create.addEventListener('click',async()=>{
    if(busy||uncertain||!current())return;busy=true;controls();
    try{
      const messages=entries.filter(e=>e.check.checked).map(({m,text})=>({message_id:m.message_id,...(!m.search_display&&text.value!==m.content?{content:text.value}:{})}));
      const result=await request(`/chats/${snapshot.chat_id}/shares`,{messages,expires_in_seconds:Number(expiry.value)});
      if(!current())return;
      if(!/^[A-Za-z0-9_-]{43}$/.test(result.token))throw Error();
      link.href=`${location.origin}/user/shared.html#${result.token}`;link.textContent=link.href;link.hidden=false;copy.hidden=false;
      create.disabled=true;uncertain=true;status.textContent='';
    }catch{status.textContent=t.error;uncertain=true;}finally{busy=false;controls();}
  });
  refresh.addEventListener('click',async()=>{if(!current()||busy)return;busy=true;controls();try{await refreshLinks();}catch{status.textContent=t.error;}finally{busy=false;controls();}});
  copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(link.href);status.textContent=t.copied;}catch{status.textContent=t.error;}});
  close.addEventListener('click',()=>dialog.close());dialog.addEventListener('close',clear);
  return {update(){trigger.disabled=!available();if(dialog.open&&owner!==identity())dialog.close();}};
}
