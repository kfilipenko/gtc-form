const {chromium}=require(require.resolve('@playwright/test',{paths:[process.cwd()]}));
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
 const page=await browser.newPage(); const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const card=(id,time)=>({id,date:'2026-10-02',published_at:time,title:'Материал '+id,status_label:'На проверке',summary:'Тест',notes:[],files:[],status:'REVISE'});
 const review={posts:[],images:[],gtc1_notes:[],video_notes:[],transcript:{},calendar:'',handoff_cards:[],
 test_results:[card('earlier','2026-10-02T08:00:00Z'),{...card('duplicate','2026-10-02T10:01:00Z'),duplicate_of:'latest'},
 {...card('latest','2026-10-02T10:00:00Z'),duplicate_deliveries:[{id:'duplicate',published_at:'2026-10-02T10:01:00Z'}]},card('legacy',null)]};
 await page.route('**/api/travelgtc/v1/crm/content-review/pilot-20260922',route=>route.fulfill({json:{ok:true,review}}));
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:900});
  await page.goto((process.env.GALLERY_URL||'http://127.0.0.1:4197')+'/crm/strategy/content-review/#test-duplicate');
  await page.reload();
  await page.waitForSelector('#review-workspace:not([hidden])');
  assert.equal(await page.locator('.test-card').count(),3);
  assert.deepEqual(await page.locator('.test-card').evaluateAll(xs=>xs.map(x=>x.id)),['test-latest','test-earlier','test-legacy']);
  assert.match(await page.locator('#test-latest').innerText(),/10:00:00 UTC/);
  assert.equal(await page.getByText('Последняя публикация',{exact:true}).count(),1);
  assert.equal(await page.locator('#test-duplicate').evaluate(e=>e.closest('article').id),'test-latest');
  assert.match(await page.locator('#test-legacy').innerText(),/точное время публикации не сохранено/i);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.locator('#test-latest summary').filter({hasText:'Повторные поставки'}).click();
  assert.match(await page.locator('#test-latest').innerText(),/10:01:00 UTC/);
  await page.screenshot({path:'/tmp/travelgtc-gallery-publication-20261002/gallery-'+width+'.png',fullPage:false});
 }
 assert.deepEqual(errors,[]);console.log('PASS: desktop/mobile time, order, latest badge, duplicates, old anchor, history, unknown time, layout; no page errors');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
