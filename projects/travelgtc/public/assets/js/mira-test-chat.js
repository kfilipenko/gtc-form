(() => {
 const start=document.querySelector('#start'),form=document.querySelector('#chat'),status=document.querySelector('#status'),messages=document.querySelector('#messages');
 async function api(path,body){const r=await fetch('/api/travelgtc/v1/crm/mira-test/'+path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw Error(r.status===401||r.status===403?'Войдите под аккаунтом администратора CRM.':'Запрос не выполнен. Начните новый тест или повторите позже.');return r.json();}
 function message(title,text){const block=document.createElement('article');block.className='crm-message';const heading=document.createElement('strong');heading.textContent=title;const body=document.createElement('p');body.style.whiteSpace='pre-wrap';body.textContent=text;block.append(heading,body);messages.append(block);block.scrollIntoView({block:'start',behavior:'smooth'});}
 start.addEventListener('click',async()=>{start.disabled=true;try{await api('session',{});messages.replaceChildren();form.hidden=false;status.textContent='ТЕСТОВЫЙ СЕАНС — настоящие коды не расходуются.';}catch(e){status.textContent=e.message;}finally{start.disabled=false;}});
 form.addEventListener('submit',async e=>{e.preventDefault();const question=form.querySelector('textarea'),button=form.querySelector('button'),text=question.value.trim();if(!text)return;button.disabled=true;start.disabled=true;
  try{const r=await api('chat',{question:text});message('Тестовый посетитель',text);message('Мира',r.answer);question.value='';}catch(e){status.textContent=e.message;}finally{button.disabled=false;start.disabled=false;}});
})();
