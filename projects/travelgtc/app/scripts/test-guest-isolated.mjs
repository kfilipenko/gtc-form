// Explicit isolated socket only; never reads production environment or credentials.
import assert from 'node:assert/strict';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {InvitationStore,recipientKey} from '../dist/src/modules/ai/guestInvitations/store.js';
import {BoundInvitationChat} from '../dist/src/modules/ai/guestInvitations/chat.js';
import {GuestChatService} from '../dist/src/modules/ai/guestChat.js';
import {createTravelGtcApp} from '../dist/src/server/createApp.js';
import {loadConfig} from '../dist/src/server/config.js';
import {MemoryAuthStore} from '../dist/src/modules/auth/stores/memoryAuthStore.js';
import {MemoryLeadStore} from '../dist/src/modules/public-leads/stores/memoryLeadStore.js';
const socket='/tmp/gtc-mira-fix-20261122/socket';
const databaseUrl=`postgresql:///postgres?host=${encodeURIComponent(socket)}&port=55489`;
const pool=new pg.Pool({connectionString:databaseUrl});
const checks=[];let app;
try {
 for(const file of (await readdir(new URL('../migrations/',import.meta.url))).filter(f=>f.endsWith('.sql')).sort())
  await pool.query(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
 await pool.query(await readFile(new URL('../tests/fixtures/invitation-schema.sql',import.meta.url),'utf8'));
 const key=randomBytes(32);let mode='available';let observes=0;
 const store=new InvitationStore(pool,key,true,u=>u==='https://example.test/guest',async()=>{observes++;return {status:mode==='stale'?'available':mode,checkedAt:mode==='stale'?'2000-01-01':new Date().toISOString()};});
 await store.importExclusive(Array.from({length:8},(_,i)=>({ordinal:i+1,invitation:{landingUrl:'https://example.test/guest',code:`SYNTHETIC-${i}`},sourceReference:'isolated-fixture',validityConfirmed:true})),'EXCLUSIVE_PREVIOUSLY_UNSENT');
 const r1=recipientKey('contact','synthetic-a');
 assert.equal((await store.allocate(r1,false,true)).status,'not_assigned');assert.equal(observes,0);checks.push('repeat without assignment neither observes nor allocates');
 const first=await store.allocate(r1);assert.equal(first.status,'assigned');
 const before=(await pool.query('select assigned_at from mira_invitation_assignments where recipient_key=$1',[r1])).rows[0].assigned_at.toISOString();
 const repeats=await Promise.all(Array.from({length:5},()=>store.allocate(r1,false,true)));
 assert.ok(repeats.every(x=>x.status==='assigned'&&x.reused&&x.invitation.code===first.invitation.code));
 assert.equal((await pool.query('select assigned_at from mira_invitation_assignments where recipient_key=$1',[r1])).rows[0].assigned_at.toISOString(),before);checks.push('concurrent repeats/lost response preserve same code and original reservation');
 for(const state of ['unknown','stale','redeemed','expired']){mode=state;const r=await store.allocate(r1,false,true);assert.equal(r.status,state==='redeemed'?'already_redeemed':state==='expired'?'expired':'unavailable');}
 assert.equal((await pool.query('select count(*)::int n from mira_invitation_assignments')).rows[0].n,1);checks.push('unverified/redeemed/expired repeat never creates another assignment');mode='available';
 const distinct=await Promise.all(['b','c','d'].map(x=>store.allocate(recipientKey('contact',x))));assert.equal(new Set(distinct.map(r=>r.invitation.code)).size,3);checks.push('parallel recipients remain isolated');
 // Remaining pool exhausted; only aged verified assignments may be recycled.
 await pool.query("update mira_invitation_pool set state='unavailable' where state='available'");
 assert.equal((await store.allocate(recipientKey('contact','too-early'))).status,'empty');
 await pool.query("update mira_invitation_pool set state='assigned' where id=(select invitation_id from mira_invitation_assignments where recipient_key=$1)",[r1]);
 await pool.query("update mira_invitation_assignments set assigned_at=now()-interval '11 days' where recipient_key=$1",[r1]);
 const recycled=await store.allocate(recipientKey('contact','new-owner'));assert.equal(recycled.status,'assigned');
 assert.equal((await store.allocate(r1,false,true)).status,'not_assigned');assert.equal((await pool.query('select count(*)::int n from mira_invitation_history where recipient_key=$1',[r1])).rows[0].n,1);checks.push('aged recycling retains history; former recipient cannot retrieve reassigned code');
 // Fresh unused synthetic records for guest pipeline regression.
 await store.importExclusive([{ordinal:20,invitation:{code:'SYNTHETIC-PIPELINE',landingUrl:'https://example.test/guest'},sourceReference:'isolated',validityConfirmed:true}],'EXCLUSIVE_PREVIOUSLY_UNSENT');
 const guest=new GuestChatService(pool,new BoundInvitationChat(store));const token=await guest.start();let calls=0;const ask=async()=>{calls++;return 'model fallback';};
 const newAnswer=await guest.reply(token,'Дай гостевой код',ask);assert.match(newAnswer.answer,/SYNTHETIC-PIPELINE/);
 const retry=await guest.reply(token,'Повтори его',ask);assert.match(retry.answer,/SYNTHETIC-PIPELINE/);assert.equal(calls,0);checks.push('guest request and contextual repeat bypass model and return actual ledger assignment');
 const authStore=new MemoryAuthStore();
 const config={...loadConfig({TRAVELGTC_APP_ENV:'test',TRAVELGTC_DATABASE_URL:databaseUrl,TRAVELGTC_MIRA_GUEST_CHAT_ENABLED:'true',TRAVELGTC_CRM_AUTH_MODE:'session'}),rateLimitMax:200};
 app=await createTravelGtcApp({config,store:new MemoryLeadStore(),authStore,invitationService:{handle:async()=>{throw Error('TEST_MUST_NOT_TOUCH_REAL_SERVICE');}}});
 const reg=await app.inject({method:'POST',url:'/api/travelgtc/v1/auth/register',payload:{display_name:'Isolated operator',email:'operator@example.test',password:'Synthetic-Password-2026!',primary_channel:'email',phone:'+12025550100',consent_version:'travelgtc-identity-consent-v1',account_terms_consent:true,privacy_consent:true}});assert.equal(reg.statusCode,201,reg.body);
 const cookie=String(reg.headers['set-cookie']).split(';')[0];const userId=reg.json().user.userId;
 for(const url of ['/api/travelgtc/v1/crm/mira-test/session','/api/travelgtc/v1/crm/mira-test/chat']){const r=await app.inject({method:'POST',url,headers:{cookie},payload:{question:'Хочу гостевой доступ'}});assert.equal(r.statusCode,403);}
 await authStore.ensureProjectRole(userId,'travelgtc','admin','isolated');
 const cross=await app.inject({method:'POST',url:'/api/travelgtc/v1/crm/mira-test/session',headers:{cookie,'sec-fetch-site':'cross-site'},payload:{}});assert.equal(cross.statusCode,403);
 const start=await app.inject({method:'POST',url:'/api/travelgtc/v1/crm/mira-test/session',headers:{cookie},payload:{}});assert.equal(start.statusCode,200,start.body);
 const testCookie=String(start.headers['set-cookie']).split(';')[0];
 const testReply=await app.inject({method:'POST',url:'/api/travelgtc/v1/crm/mira-test/chat',headers:{cookie:cookie+'; '+testCookie},payload:{question:'Хочу гостевой доступ'}});assert.equal(testReply.statusCode,200,testReply.body);assert.match(testReply.json().answer,/Настоящий код здесь не выдаётся/);checks.push('admin-only isolated test access; CSRF denied; no real invitation service call');
 for(const endpoint of ['leads','customers','chats']){
  const customer=await app.inject({url:`/api/travelgtc/v1/crm/${endpoint}`,headers:{cookie}});assert.equal(customer.statusCode,200,customer.body);assert.ok(customer.json()[endpoint].every(r=>!r.is_test));
  const test=await app.inject({url:`/api/travelgtc/v1/crm/${endpoint}?dataset=test`,headers:{cookie}});assert.equal(test.statusCode,200,test.body);assert.equal(test.json()[endpoint].length,1);assert.ok(test.json()[endpoint].every(r=>r.is_test));
 }
 assert.equal((await pool.query('select count(*)::int n from travelgtc_customer_interactions')).rows[0].n,4);checks.push('all three CRM lists and reporting view exclude test interactions by default');
 const tc=(await pool.query('select id::text from travelgtc_contacts where is_test')).rows[0].id;
 const change=await app.inject({method:'PATCH',url:`/api/travelgtc/v1/crm/customers/${tc}/test-classification`,headers:{cookie},payload:{is_test:false,reason:'Synthetic rollback verification'}});assert.equal(change.statusCode,200,change.body);
 const invalid=await app.inject({method:'POST',url:'/api/travelgtc/v1/crm/mira-test/chat',headers:{cookie:cookie+'; '+testCookie},payload:{question:'Хочу гостевой доступ'}});assert.equal(invalid.statusCode,403);
 assert.equal((await pool.query('select count(*)::int n from travelgtc_test_classification_history where contact_id=$1',[tc])).rows[0].n,2);checks.push('classification reversible and audited; test endpoint rejects customer session');
 const result={passed:checks.length,checks,real_codes_used:false,model_calls:0,database:'isolated PostgreSQL Unix socket'};
 console.log(JSON.stringify(result,null,2));await writeFile('/tmp/gtc-mira-fix-20261122/isolated-results.json',JSON.stringify(result,null,2));
}finally{if(app)await app.close();await pool.end();}
