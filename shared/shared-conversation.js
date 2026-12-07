import { messageText } from './conversation-format.js';
const token=location.hash.slice(1);history.replaceState(null,'',location.pathname);
const status=document.getElementById('status'),root=document.getElementById('snapshot');
try{
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw Error();
  const response=await fetch('/api/chat/v1/shared',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error();const data=await response.json();
  document.querySelector('h1').textContent=data.title||'GTC Chat';
  for(const m of data.messages){const section=document.createElement('section'),label=document.createElement('h2'),body=document.createElement('pre');
    label.textContent=(m.role==='user'?'User':'GTC Agent')+(m.redacted?' (edited by owner)':'');body.textContent=messageText(m);
    if(m.request_state&&m.request_state!=='completed')label.textContent+=` (${m.request_state})`;
    section.append(label,body);root.appendChild(section);}
  status.textContent=`Read-only snapshot. Expires: ${data.expires_at}`;
}catch{root.replaceChildren();status.textContent='This link is unavailable, expired or revoked.';}
