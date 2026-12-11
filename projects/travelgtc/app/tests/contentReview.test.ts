import { beforeAll, afterAll, describe, expect, test } from 'vitest';
import { mkdtemp, writeFile, symlink, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createTravelGtcApp } from '../src/server/createApp.js';
import type { TravelGtcConfig } from '../src/server/config.js';
import { MemoryAuthStore } from '../src/modules/auth/stores/memoryAuthStore.js';
import { MemoryLeadStore } from '../src/modules/public-leads/stores/memoryLeadStore.js';
const baseConfig: TravelGtcConfig = {
  appEnv: 'test',
  host: '127.0.0.1',
  port: 0,
  publicLeadCaptureEnabled: false,
  accountLeadCaptureEnabled: true,
  crmAuthMode: 'session',
  agentIntakeMode: 'stub',
  parentNetworkMode: 'none',
  aiChatMode: 'stub',
  azureAiAgentName: 'AI-TravelGTC',
  azureAiAgentVersion: '5',
  referralRegistrationUrl: 'https://www.mwrlife.com/KFilip909',
  emailNotificationMode: 'disabled',
  leadNotificationTo: 'kfilipenko@kmf.ru',
  leadNotificationFrom: 'TravelGTC <no-reply@travelgtc.com>',
  smtpPort: 587,
  smtpSecure: false,
  consentVersion: 'travelgtc-consent-v1',
  identityConsentVersion: 'travelgtc-identity-consent-v1',
  sessionCookieName: 'gtc_travelgtc_session',
  sessionTtlDays: 7,
  authSecureCookies: false,
  authEmailVerificationTestMode: true,
  rateLimitWindowSeconds: 60,
  rateLimitMax: 10,
};
const route = '/api/travelgtc/v1/crm/content-review/pilot-20260922';
let app: FastifyInstance;
let directory: string;
const cookies: Record<string, string> = {};
const auth = new MemoryAuthStore();
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'content-review-test-'));
  await writeFile(join(directory, 'review.json'), JSON.stringify({ posts: [{ body: 'private draft' }] }));
  await writeFile(join(directory, 'travelgtc-pilot-video.mp4'), Buffer.from('0123456789'));
  await writeFile(join(directory, 'travelgtc-pilot.vtt'), 'WEBVTT\n');
  await writeFile(join(directory, 'test-results.json'), JSON.stringify({ schema_version: 1, tests: [{
    id: 'sora-kling-20260923-v1', title: 'New private test', files: [
      { file: 'test-sora-kling-20260923-v1--combined.mp4' },
      { file: 'test-sora-kling-20260923-v1--symlink.mp4' },
      { file: '../../etc/passwd' },
    ],
  }] }));
  await writeFile(join(directory, 'test-sora-kling-20260923-v1--combined.mp4'), 'abcdefghij');
  await writeFile(join(directory, 'test-sora-kling-20260923-v1--unlisted.mp4'), 'private unlisted bytes');
  await symlink('/etc/passwd', join(directory, 'test-sora-kling-20260923-v1--symlink.mp4'));
  await symlink('/etc/passwd', join(directory, 'need-a.png'));
  app = await createTravelGtcApp({ config: baseConfig, store: new MemoryLeadStore(), authStore: auth, contentReviewDirectory: directory });
  for (const role of ['customer', 'team', 'admin', 'other-project']) {
    const response = await app.inject({ method: 'POST', url: '/api/travelgtc/v1/auth/register', payload: {
      display_name: 'Review Test', email: `${role}@example.com`, password: 'SyntheticTest123!',
      primary_channel: 'email', phone: '+12025550123', consent_version: baseConfig.identityConsentVersion,
      account_terms_consent: true, privacy_consent: true,
    } });
    expect(response.statusCode).toBe(201);
    const user = auth.listUsers().find((user) => user.email === `${role}@example.com`)!;
    cookies[role] = String(response.headers['set-cookie']).split(';')[0];
    if (role === 'team' || role === 'admin') await auth.ensureProjectRole(user.userId, 'travelgtc', role, 'test');
    if (role === 'other-project') await auth.ensureProjectRole(user.userId, 'other-project', 'team', 'test');
  }
});
afterAll(async () => { await app?.close(); if (directory) await rm(directory, { recursive: true, force: true }); });

describe('Protected content review', () => {
  test('adds new test metadata while preserving the pilot', async () => {
    const r = await app.inject({ url: route, headers: { cookie: cookies.team } });
    expect(r.statusCode).toBe(200);
    expect(r.json().review.test_results[0].title).toBe('New private test');
    expect(r.json().review.posts[0].body).toBe('private draft');
  });
  test.each(['anonymous', 'customer', 'other-project'])('new media denies %s', async (role) => {
    const r = await app.inject({ url: `${route}/files/test-sora-kling-20260923-v1--combined.mp4`, headers: cookies[role] ? { cookie: cookies[role] } : {} });
    expect(r.statusCode).toBe(403);
  });
  test('new media supports seek and HEAD after authorization', async () => {
    const url = `${route}/files/test-sora-kling-20260923-v1--combined.mp4`;
    const r = await app.inject({ url, headers: { cookie: cookies.team, range: 'bytes=2-4' } });
    expect(r.statusCode).toBe(206); expect(r.body).toBe('cde');
    const head = await app.inject({ method: 'HEAD', url, headers: { cookie: cookies.team } });
    expect(head.statusCode).toBe(200); expect(head.headers['content-length']).toBe('10');
    expect(head.headers['cache-control']).toBe('private, no-store');
  });
  test.each(['test-sora-kling-20260923-v1--symlink.mp4', 'test-sora-kling-20260923-v1--unlisted.mp4', 'test-results.json'])('new index does not expose %s', async (name) => {
    const r = await app.inject({ url: `${route}/files/${name}`, headers: { cookie: cookies.team } });
    expect(r.statusCode).toBe(404);
  });
  test.each(['anonymous', 'customer', 'other-project'])('denies %s metadata and direct media', async (role) => {
    for (const url of [route, `${route}/files/travelgtc-pilot-video.mp4`]) {
      const response = await app.inject({ url, headers: cookies[role] ? { cookie: cookies[role] } : {} });
      expect(response.statusCode).toBe(403);
      expect(response.body).not.toContain('private draft');
      expect(response.headers['cache-control']).toBe('private, no-store');
    }
  });
  test.each(['team', 'admin'])('permits %s and preserves private cache policy', async (role) => {
    const response = await app.inject({ url: route, headers: { cookie: cookies[role] } });
    expect(response.statusCode).toBe(200);
    expect(response.json().review.posts[0].body).toBe('private draft');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['vary']).toContain('Cookie');
  });
  test('rejects another origin despite global CORS', async () => {
    const response = await app.inject({ url: route, headers: { cookie: cookies.team, origin: 'https://untrusted.example' } });
    expect(response.statusCode).toBe(403);
    const noOrigin = await app.inject({ url: `${route}/files/travelgtc-pilot-video.mp4`, headers: { cookie: cookies.team, 'sec-fetch-site': 'cross-site' } });
    expect(noOrigin.statusCode).toBe(403);
  });
  test.each([['bytes=2-4', '234'], ['bytes=7-', '789'], ['bytes=-3', '789'], ['bytes=8-99', '89']])('serves playable range %s', async (range, body) => {
    const response = await app.inject({ url: `${route}/files/travelgtc-pilot-video.mp4`, headers: { cookie: cookies.team, range } });
    expect(response.statusCode).toBe(206);
    expect(response.body).toBe(body);
    expect(Number(response.headers['content-length'])).toBe(body.length);
    expect(response.headers['content-type']).toBe('video/mp4');
    expect(response.headers['content-range']).toMatch(/^bytes \d+-\d+\/10$/);
  });
  test.each(['bytes=11-', 'bytes=5-2', 'bytes=0-1,5-6', 'bytes=-0', 'bytes=-', 'bytes=9999999999999999999999-'])('rejects invalid range %s', async (range) => {
    const response = await app.inject({ url: `${route}/files/travelgtc-pilot-video.mp4`, headers: { cookie: cookies.team, range } });
    expect(response.statusCode).toBe(416);
    expect(response.headers['content-range']).toBe('bytes */10');
  });
  test('HEAD, full media and VTT have correct types and lengths', async () => {
    const head = await app.inject({ method: 'HEAD', url: `${route}/files/travelgtc-pilot-video.mp4`, headers: { cookie: cookies.team } });
    expect(head.statusCode).toBe(200); expect(head.body).toBe(''); expect(head.headers['content-length']).toBe('10');
    const full = await app.inject({ url: `${route}/files/travelgtc-pilot-video.mp4`, headers: { cookie: cookies.team } });
    expect(full.statusCode).toBe(200); expect(full.body).toBe('0123456789');
    const vtt = await app.inject({ url: `${route}/files/travelgtc-pilot.vtt`, headers: { cookie: cookies.team } });
    expect(vtt.headers['content-type']).toContain('text/vtt'); expect(vtt.body).toBe('WEBVTT\n');
  });
  test.each(['need-a.png', 'missing.png', '__proto__', 'review.json', '..%2F..%2Fetc%2Fpasswd'])('does not serve symlinks or unlisted files: %s', async (name) => {
    const response = await app.inject({ url: `${route}/files/${name}`, headers: { cookie: cookies.team } });
    expect(response.statusCode).toBe(404);
    expect(response.body).not.toContain('root:');
  });
  test('revoked sessions cannot read an existing media URL', async () => {
    await app.inject({ method: 'POST', url: '/api/travelgtc/v1/auth/logout', headers: { cookie: cookies.customer } });
    const response = await app.inject({ url: `${route}/files/travelgtc-pilot-video.mp4`, headers: { cookie: cookies.customer } });
    expect(response.statusCode).toBe(403);
  });
});

describe('Private owner video uploads',()=>{
 const box=(type:string,body:Buffer)=>{const header=Buffer.alloc(8);header.writeUInt32BE(8+body.length);header.write(type,4);return Buffer.concat([header,body]);};
 const handler=Buffer.alloc(20);handler.write('vide',8);
 const mp4=Buffer.concat([box('ftyp',Buffer.from('isom0000isom')),box('moov',box('trak',box('mdia',box('hdlr',handler)))),box('mdat',Buffer.alloc(24,1))]);
 const req=(role:string)=>({cookie:cookies[role]});
 test.each(['anonymous','customer','other-project'])('denies upload by %s before accepting body',async role=>{
  const r=await app.inject({method:'POST',url:route+'/uploads',headers:cookies[role]?req(role):{},payload:{title:'No',size:mp4.length}});expect(r.statusCode).toBe(403);
 });
 test('rejects foreign origin for a team member',async()=>{
  const r=await app.inject({method:'POST',url:route+'/uploads',headers:{...req('team'),origin:'https://foreign.example'},payload:{title:'No',size:mp4.length}});expect(r.statusCode).toBe(403);
 });
 test('uploads in chunks, keeps bytes, serves privately and finalizes idempotently',async()=>{
  const start=await app.inject({method:'POST',url:route+'/uploads',headers:req('team'),payload:{title:'Gemini <script>test</script>',size:mp4.length}});expect(start.statusCode).toBe(200);const id=start.json().id;
  const wrongOwner=await app.inject({method:'PUT',url:route+'/uploads/'+id+'?offset=0',headers:{...req('admin'),'content-type':'application/octet-stream'},payload:mp4});expect(wrongOwner.statusCode).toBe(403);
  const wrongOffset=await app.inject({method:'PUT',url:route+'/uploads/'+id+'?offset=1',headers:{...req('team'),'content-type':'application/octet-stream'},payload:mp4});expect(wrongOffset.statusCode).toBe(409);
  for(const [offset,part] of [[0,mp4.subarray(0,24)],[24,mp4.subarray(24)]] as const){const r=await app.inject({method:'PUT',url:route+'/uploads/'+id+'?offset='+offset,headers:{...req('team'),'content-type':'application/octet-stream'},payload:part});expect(r.statusCode).toBe(200);}
  const finish=await app.inject({method:'POST',url:route+'/uploads/'+id+'/complete',headers:req('team'),payload:{}});expect(finish.statusCode).toBe(200);const card=finish.json().card;expect(card.title).toContain('<script>');expect(Number.isFinite(Date.parse(card.published_at))).toBe(true);
  const retry=await app.inject({method:'POST',url:route+'/uploads/'+id+'/complete',headers:req('team'),payload:{}});expect(retry.json().card).toEqual(card);
  const media=route+'/files/'+card.files[0].file;
  const download=await app.inject({url:media+'?download=1',headers:req('team')});expect(download.statusCode).toBe(200);expect(download.rawPayload).toEqual(mp4);expect(download.headers['content-disposition']).toContain('attachment');
  const range=await app.inject({url:media,headers:{...req('team'),range:'bytes=0-23'}});expect(range.statusCode).toBe(206);expect(range.rawPayload).toEqual(mp4.subarray(0,24));
  expect((await app.inject({url:media})).statusCode).toBe(403);
  const catalog=await app.inject({url:route,headers:req('team')});expect(catalog.json().review.test_results[0].id).toBe(card.id);
 });
 test('rejects oversized declaration, incomplete and fake MP4; cancellation cleans staging',async()=>{
  expect((await app.inject({method:'POST',url:route+'/uploads',headers:req('team'),payload:{title:'Too big',size:201*1024*1024}})).statusCode).toBe(400);
  const start=await app.inject({method:'POST',url:route+'/uploads',headers:req('team'),payload:{title:'Fake',size:64}});const id=start.json().id;
  expect((await app.inject({method:'POST',url:route+'/uploads/'+id+'/complete',headers:req('team'),payload:{}})).statusCode).toBe(409);
  await app.inject({method:'PUT',url:route+'/uploads/'+id+'?offset=0',headers:{...req('team'),'content-type':'application/octet-stream'},payload:Buffer.alloc(64)});
  expect((await app.inject({method:'POST',url:route+'/uploads/'+id+'/complete',headers:req('team'),payload:{}})).statusCode).toBe(422);
  expect((await app.inject({method:'DELETE',url:route+'/uploads/'+id,headers:req('team')})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:route+'/uploads/'+id+'/complete',headers:req('team'),payload:{}})).statusCode).toBe(404);
 });
});

describe('Private multi-format materials',()=>{
 const req=()=>({cookie:cookies.team});
 const box=(type:string,body:Buffer)=>{const head=Buffer.alloc(8);head.writeUInt32BE(body.length+8);head.write(type,4);return Buffer.concat([head,body]);};
 const handler=Buffer.alloc(20);handler.write('soun',8);
 const audioMp4=Buffer.concat([box('ftyp',Buffer.from('M4A 0000isom')),box('moov',box('trak',box('mdia',box('hdlr',handler)))),box('mdat',Buffer.alloc(16,1))]);
 const png=Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000b49444154789c636000020000050001a5f645400000000049454e44ae426082','hex');
 const jpg=Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9','hex');
 const webp=Buffer.concat([Buffer.from('RIFF'),Buffer.from([16,0,0,0]),Buffer.from('WEBPVP8 '),Buffer.alloc(8)]);
 const pdf=Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF');
 const mp3=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(32)]);
 const wav=Buffer.concat([Buffer.from('RIFF'),Buffer.alloc(4),Buffer.from('WAVEfmt '),Buffer.alloc(28),Buffer.from('data'),Buffer.alloc(8)]);
 const zip=(kind:'docx'|'xlsx'|'pptx')=>{
  const target={docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'}[kind];
  const local:Buffer[]=[],central:Buffer[]=[];let offset=0;
  for(const name of ['[Content_Types].xml',target]){const n=Buffer.from(name),data=Buffer.from('<xml/>');const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(n.length,26);h.writeUInt32LE(data.length,18);h.writeUInt32LE(data.length,22);local.push(h,n,data);
   const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(n.length,28);c.writeUInt32LE(data.length,20);c.writeUInt32LE(data.length,24);c.writeUInt32LE(offset,42);central.push(c,n);offset+=h.length+n.length+data.length;}
  const centralSize=central.reduce((n,b)=>n+b.length,0),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(2,8);end.writeUInt16LE(2,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,...central,end]);
 };
 async function upload(name:string,bytes:Buffer){
  const start=await app.inject({method:'POST',url:route+'/uploads',headers:req(),payload:{title:name,name,size:bytes.length,group_id:'office-krasnodar-256',room:'Кабинет 1',comment:'Оригинал для монтажа'}});
  expect(start.statusCode).toBe(200);const id=start.json().id;
  const chunk=await app.inject({method:'PUT',url:route+'/uploads/'+id+'?offset=0',headers:{...req(),'content-type':'application/octet-stream'},payload:bytes});expect(chunk.statusCode).toBe(200);
  return app.inject({method:'POST',url:route+'/uploads/'+id+'/complete',headers:req(),payload:{}});
 }
 test('accepts multiple photos, PDF, audio and documents with private playback and download',async()=>{
  for(const [name,bytes,kind] of [['room.png',png,'image'],['room.jpg',jpg,'image'],['plan.pdf',pdf,'pdf'],['voice.mp3',mp3,'audio'],['notes.txt',Buffer.from('Описание помещения'),'document'],['brief.docx',zip('docx'),'document']] as const){
   const done=await upload(name,bytes);expect(done.statusCode, name+': '+done.body).toBe(200);const card=done.json().card;
   expect(card.group_id).toBe('office-krasnodar-256');expect(card.project_id).toBe('0040');expect(card.room).toBe('Кабинет 1');expect(card.comment).toBe('Оригинал для монтажа');expect(card.files[0].kind).toBe(kind);
   const url=route+'/files/'+card.files[0].file;
   const read=await app.inject({url,headers:req()});expect(read.statusCode).toBe(200);expect(read.rawPayload).toEqual(bytes);expect(read.headers['x-content-type-options']).toBe('nosniff');
   expect((await app.inject({url})).statusCode).toBe(403);
   const download=await app.inject({url:url+'?download=1',headers:req()});expect(download.rawPayload).toEqual(bytes);expect(download.headers['content-disposition']).toContain('attachment');
  }
  const catalog=await app.inject({url:route,headers:req()});expect(catalog.json().review.upload_groups).toEqual(expect.arrayContaining([expect.objectContaining({id:'office-krasnodar-256'})]));
  expect(catalog.json().review.test_results.filter((item:any)=>item.group_id==='office-krasnodar-256').length).toBeGreaterThanOrEqual(6);
 });
 test.each([['scene.webp',webp],['voice.wav',wav],['voice.m4a',audioMp4],['notes.md',Buffer.from('# Notes')],['sheet.xlsx',zip('xlsx')],['slides.pptx',zip('pptx')]])('validates %s',async(name,bytes)=>{
  const done=await upload(name,bytes);expect(done.statusCode).toBe(200);
 });
 test('rejects renamed executable, wrong Office type, unknown group and oversize',async()=>{
  const spoof=await upload('fake.png',Buffer.from('<script>alert(1)</script>'));expect(spoof.statusCode).toBe(422);
  const wrong=await upload('fake.docx',zip('xlsx'));expect(wrong.statusCode).toBe(422);
  const unknown=await app.inject({method:'POST',url:route+'/uploads',headers:req(),payload:{title:'x',name:'x.pdf',size:10,group_id:'other'}});expect(unknown.statusCode).toBe(400);
  const oversize=await app.inject({method:'POST',url:route+'/uploads',headers:req(),payload:{title:'x',name:'x.png',size:26*1024*1024}});expect(oversize.statusCode).toBe(400);
 });
 test('keeps the historic MP4 upload URL and bytes readable',async()=>{
  const id='12345678-1234-4123-8123-123456789abc',bytes=Buffer.from('historic MP4 bytes');
  await mkdir(join(directory,'owner-uploads'),{recursive:true});
  await writeFile(join(directory,'owner-uploads',id+'.json'),JSON.stringify({id,owner:'legacy-user',title:'Historic video',size:bytes.length,created:'2026-09-25T00:00:00Z',ready:true,published:'2026-09-25T00:00:00Z',sha256:'legacy'}));
  await writeFile(join(directory,'owner-uploads',id+'.mp4'),bytes);
  const url=route+'/files/test-upload-'+id+'--video.mp4';
  const read=await app.inject({url,headers:req()});expect(read.statusCode).toBe(200);expect(read.rawPayload).toEqual(bytes);
  expect((await app.inject({url})).statusCode).toBe(403);
 });
});
