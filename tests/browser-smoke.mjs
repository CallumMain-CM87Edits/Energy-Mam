// Optional local smoke test: Node 24, Playwright and a local Chromium (set CHROMIUM_PATH).
// Uses a local in-memory SQLite fixture; never contacts production or writes real files.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import worker from '../src/worker.js';
const db=new DatabaseSync(':memory:');
for(const f of ['schema.sql','migrations/002_metadata.sql','migrations/003_storage_provenance.sql','migrations/004_audit_dates.sql'])db.exec(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
function prep(sql){const s=db.prepare(sql);return {bind(...args){return {first:async()=>s.get(...args),all:async()=>({results:s.all(...args)}),run:async()=>({meta:{changes:Number(s.run(...args).changes)}})}},all:async()=>({results:s.all()}),first:async()=>s.get()}}
const seed=[
 ['Energy Voice','ADIPEC 2026/Interview','Interview – technical director','ADIPEC 2026','Example Company','2026-10-01'],
 ['Energy Voice','ADIPEC 2026/B-roll','Conference B-roll','ADIPEC 2026','Example Company','2026-10-02'],
 ['Energy Voice','3T shoot','3T – training footage','3T','3T','2026-12-03'],
 ['E-FWD','CCL interview','CCL – interview','CCL','CCL','2026-09-07'],
 ['Energy Voice','Glasgow event','All-Energy Glasgow','All-Energy','Example Company','2026-05-14'],
 ['Energy Voice','Old project','Extremely long name – raw footage from a project with a long filename'.repeat(2),'Old project','Example Company','2025-09-01'],
 ['Energy Voice','Unknown project','Unknown date clip','Unknown project','Other',''],
 ['E-FWD','FWD podcast','FWD Thinking – podcast','FWD Thinking','Other','2026-11-04']
];
for(const [i,[brand,folder,title,project,company,day]] of seed.entries()){
 const id='1:'+i,key='demo.example/'+id,filename='Camera_'+i+'.MOV',path='/Energy/'+(brand==='E-FWD'?'EFWD':brand)+'/'+folder+'/'+filename;
 db.prepare('INSERT INTO assets(asset_key,filespace,file_id,path,filename,brand,direct_link,status,duration_seconds,size_bytes,modified_ns,checked_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(key,'demo.example',id,path,filename,brand,'lucid://demo.example/file/'+id+'/'+filename,'created',30+i,100000000+i*1000,'1798117425123456789','2026-12-25T12:00:00Z');
 db.prepare('INSERT INTO asset_metadata(asset_key,source_path,display_name,project,companies,review_status,content_type) VALUES(?,?,?,?,?,?,?)').run(key,path,title,project,company,'verified','Interview');
 if(day)db.prepare('INSERT INTO asset_audit_added(asset_key,created_us,date_added) VALUES(?,?,?)').run(key,Date.parse(day+'T12:00:00Z')*1000,day);
}
const types={'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.ttf':'font/ttf'};
const env={BROWSER_PASSWORD:'test-password',IMPORT_TOKEN:'test-import',DB:{prepare:prep,batch:async s=>Promise.all(s.map(x=>x.run()))},THUMBNAILS:{get:async()=>null},ASSETS:{fetch:async req=>{
 const path=new URL(req.url).pathname,relative=path==='/'?'index.html':path.slice(1);
 if(relative.includes('..'))return new Response('Not found',{status:404});
 try { const b=readFileSync(new URL('../public/'+relative,import.meta.url));return new Response(b,{headers:{'Content-Type':types[relative.slice(relative.lastIndexOf('.'))]||'application/octet-stream'}})}catch{return new Response('Not found',{status:404})}
}}};
const server=createServer(async(req,res)=>{
 const chunks=[];for await(const c of req)chunks.push(c);
 const r=await worker.fetch(new Request('http://localhost'+req.url,{method:req.method,headers:req.headers,...(req.method==='POST'||req.method==='PUT'?{body:Buffer.concat(chunks)}:{})}),env);
 res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
 const context=await browser.newContext({httpCredentials:{username:'mam',password:'test-password'},viewport:{width:1440,height:900},colorScheme:'light'});
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&m.text().includes('Content Security Policy'))errors.push(m.text())});
 const url='http://127.0.0.1:'+server.address().port;
 await page.goto(url);
 await page.locator('.home-project').first().waitFor();assert.equal(await page.locator('.home-project').first().locator('h3').textContent(),'3T');
 await page.locator('.year-link').first().waitFor();assert.equal(await page.locator('.year-link').count(),3);
 const shots=process.env.MAM_SCREENSHOTS; if(shots){mkdirSync(shots,{recursive:true});await page.screenshot({path:shots+'/home-light.png',fullPage:true})}
 for(const width of [320,375,390,768,1024,1440]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), 'Home overflow at '+width)}
 await page.locator('#theme-toggle').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');if(shots)await page.screenshot({path:shots+'/home-dark.png',fullPage:true});
 await page.locator('#home-q').fill('ADIPEC');await page.locator('#home-year').selectOption('2026');await page.locator('#home-month').selectOption('10');await page.locator('#home-search button').click();
 await page.locator('.asset').first().waitFor();assert.equal(await page.locator('.asset').count(),2);
 assert.equal(await page.locator('#added_month').inputValue(),'10');
 assert.ok((await page.locator('.asset .actions a').first().getAttribute('href')).startsWith('lucid://'));
 assert.ok((await page.locator('.asset .folder-link').first().getAttribute('href')).includes('reveal=true'));
 await page.locator('#list-view').click();await page.locator('.asset-table').waitFor();assert.equal(await page.locator('.asset-row').count(),2);
 await page.locator('.asset-row .asset-select').first().check();assert.equal(await page.locator('#selection-count').textContent(),'1 selected');
 await page.locator('#bulk-edit').click();await page.locator('#editor').waitFor();assert.ok(await page.locator('#tag-removals input').count()>0);await page.locator('#close-editor').click();
 await page.locator('#sort').selectOption('added_desc');await page.waitForFunction(()=>document.querySelector('.asset-row .table-name strong')?.textContent==='Conference B-roll');
 if(shots)await page.screenshot({path:shots+'/list-dark.png',fullPage:true});
 for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), 'List overflow at '+width)}
 await page.locator('#gallery-view').click();await page.locator('.asset').first().waitFor();
 await page.locator('.asset .company-tag').first().click();await page.locator('.folder-card').first().waitFor();assert.equal(await page.locator('#added_month').inputValue(),'10');assert.equal(await page.locator('#added_year').inputValue(),'2026');
 await page.locator('.folder-card').first().click();await page.locator('.asset').first().waitFor();assert.equal(await page.locator('#added_month').inputValue(),'10');
 if(shots)await page.screenshot({path:shots+'/gallery-dark.png',fullPage:true});
 await page.locator('#nav-storage').click();await page.locator('#storage-panel').waitFor();assert.ok((await page.locator('#count').textContent()).includes('No storage snapshot'));
 await page.locator('#nav-home').click();await page.locator('.home-project').first().waitFor();await page.reload();await page.locator('.home-project').first().waitFor();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 assert.deepEqual(errors,[]);console.log('Browser smoke passed: homepage, 6 responsive widths, theme persistence, date search, sorting, gallery/list, selection/edit dialog, collection drilldown, storage and original links.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));db.close()}
