import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../src/worker.js';
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/002_metadata.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/003_storage_provenance.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/002_metadata.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/004_audit_dates.sql',import.meta.url),'utf8'));
function prep(sql){
 const statement=db.prepare(sql);
 return {bind(...args){return {first:async()=>statement.get(...args),all:async()=>({results:statement.all(...args)}),run:async()=>({meta:{changes:Number(statement.run(...args).changes)}})}},all:async()=>({results:statement.all()}),first:async()=>statement.get()};
}
const bucket=new Map();
const env={BROWSER_PASSWORD:'test-password',IMPORT_TOKEN:'test-import',DB:{prepare:prep,batch:async statements=>{const results=[];for(const s of statements)results.push(await s.run());return results}},THUMBNAILS:{put:async(k,v)=>bucket.set(k,v),get:async k=>bucket.has(k)?{body:bucket.get(k)}:null},ASSETS:{fetch:async()=>new Response('HTML')}};
const basic='Basic '+btoa('mam:test-password'), bearer='Bearer test-import';
function call(path,method='GET',auth=basic,body,headers={}){return worker.fetch(new Request('https://demo.example'+path,{method,headers:{...(auth?{Authorization:auth}:{}),...headers},body}),env)}
const row={asset_key:'demo.example/1:20',filespace:'demo.example',file_id:'1:20',path:'/Energy/Energy Voice/Demo.mp4',direct_link:'lucid://demo.example/file/1:20/Demo.mp4',status:'created',duration_seconds:16,size_bytes:123,modified_ns:'1798117425123456789',checked_at:'2026-12-25T12:00:00.000Z'};
test('private routes, import, upload, pagination and replacement',async()=>{
 assert.equal((await call('/','GET',null)).status,401);
 assert.equal((await call('/app.js','GET',null)).status,401);
 assert.equal((await call('/api/assets','GET',null)).status,401);
 assert.equal((await call('/api/import','POST',basic,JSON.stringify([row]))).status,401);
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify([{...row,path:'/Other/Demo.mp4'}]))).status,400);
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify([{...row,duration_seconds:15}]))).status,400);
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify([row]))).status,200);
 let body=await (await call('/api/assets?q=1%3A20')).json();assert.equal(body.total,1);assert.equal(body.items[0].thumbnail_url,null);
 assert.equal((await (await call('/api/assets?brand=E-FWD')).json()).total,0);
 const bytes=new Uint8Array([255,216,1,2,255,217]),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 const upload='/api/upload?'+new URLSearchParams({asset:row.asset_key,checked_at:row.checked_at});
 assert.equal((await call(upload,'PUT',bearer,bytes,{'X-Thumbnail-SHA256':'0'.repeat(64)})).status,400);
 assert.equal((await call(upload,'PUT',bearer,bytes,{'X-Thumbnail-SHA256':hash})).status,200);
 assert.deepEqual(await (await call(upload,'PUT',bearer,bytes,{'X-Thumbnail-SHA256':hash})).json(),{already_present:true});
 body=await (await call('/api/assets')).json();const thumb=body.items[0].thumbnail_url;assert.ok(thumb);
 assert.equal((await call(thumb,'GET',null)).status,401);
 assert.equal((await call(thumb)).headers.get('Content-Type'),'image/jpeg');
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify([row]))).status,200);
 assert.ok((await (await call('/api/assets')).json()).items[0].thumbnail_url);
 const update={...row,modified_ns:'1798117425123456790',checked_at:'2026-12-25T12:01:00.000Z'};
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify([update]))).status,200);
 assert.equal((await (await call('/api/assets')).json()).items[0].thumbnail_url,null);
 assert.equal((await call(upload,'PUT',bearer,bytes,{'X-Thumbnail-SHA256':hash})).status,409);
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify([row]))).status,200);
 assert.equal((await (await call('/api/assets')).json()).items[0].modified_ns,update.modified_ns);
});

test('metadata import auth, exact identity/path, multi-term search, protected review and safe reruns',async()=>{
 const m={asset_key:row.asset_key,source_path:row.path,display_name:'DNV – Aberdeen – Demo',project:'EVOL DNV',series:'Energy Voice Out Loud',companies:'DNV',people_filmed:'',candidate_people:'',project_people:'Jane Example',videographer:'',location:'Aberdeen',content_type:'Interview',production_stage:'Proxy',recording_date:'2026-12-25',keywords:'Offshore wind',review_status:'needs_review',evidence:'Test only'};
 const post=(r,auth=bearer)=>call('/api/import-metadata','POST',auth,JSON.stringify([r]));
 assert.equal((await post(m,basic)).status,401);
 assert.equal((await post({...m,people_filmed:'Jane Example'})).status,400);
 assert.deepEqual(await (await post({...m,asset_key:'demo.example/9:999'})).json(),{accepted:1,applied:0,skipped:1});
 assert.deepEqual(await (await post({...m,source_path:'/Energy/Energy Voice/Wrong.mp4'})).json(),{accepted:1,applied:0,skipped:1});
 assert.deepEqual(await (await post(m)).json(),{accepted:1,applied:1,skipped:0});
 assert.deepEqual(await (await post(m)).json(),{accepted:1,applied:0,skipped:1});
 const find=async q=>(await (await call('/api/assets?'+new URLSearchParams(q))).json());
 let found=await find({q:'aberdeen DNV interview'});
 assert.equal(found.total,1);assert.equal(found.items[0].display_name,m.display_name);assert.equal(found.items[0].people_filmed,'');
 assert.equal((await find({q:'DNV misspelled'})).total,0);
 assert.equal((await find({q:'Jane Example'})).total,1);
 assert.equal((await find({hide_aux:'1'})).total,0);
 assert.equal((await find({content:'Interview'})).total,1);
 const verified={...m,people_filmed:'Jane Example',review_status:'verified'};
 assert.equal((await (await post(verified)).json()).applied,1);
 assert.equal((await (await post({...m,display_name:'wrong'})).json()).applied,0);
 assert.equal((await find({q:'Jane'})).items[0].people_filmed,'Jane Example');
 // Move the asset: stale metadata must not show. Original media fields remain usable.
 const moved={...row,path:'/Energy/Energy Voice/Moved.mp4',direct_link:'lucid://demo.example/file/1:20/Moved.mp4',checked_at:'2026-12-25T12:03:00.000Z'};
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify([moved]))).status,200);
 assert.equal((await find({q:'DNV'})).total,0);
 found=await find({q:'Moved'});assert.equal(found.items[0].display_name,null);
 assert.equal((await (await post(m)).json()).applied,0);
 assert.equal((await (await post({...m,source_path:moved.path})).json()).applied,0);
 assert.equal((await (await post({...verified,source_path:moved.path})).json()).applied,1);
});

test('exact collections, multiple projects, nested folders, directories and authorised protected edits',async()=>{
 const paths=[
  ['/Energy/Energy Voice/Callum Main - 3T/a.mp4','3t','3t'],
  ['/Energy/Energy Voice/Daily Edit/3T second shoot/b.mp4','3T second shoot','Other;  3T'],
  ['/Energy/Energy Voice/Unrelated/c.mp4','Other','3Tools'],
  ['/Energy/Energy Voice/ADIPEC 2026/Extra/d.mp4','ADIPEC 2026',''],
  ['/Energy/Energy Voice/ADIPEC 2026/Extra/Nested/e.mp4','ADIPEC 2026',''],
  ['/Energy/Energy Voice/ADIPEC 2026/Proserv/f.mp4','ADIPEC 2026','Proserv'],
  ['/Energy/Energy Voice/ADIPEC 2026/g.mp4','ADIPEC 2026',''],
 ];
 const originals=paths.map(([path],i)=>({...row,asset_key:'demo.example/3:'+i,file_id:'3:'+i,path,direct_link:'lucid://demo.example/file/3:'+i+'/'+path.split('/').at(-1)}));
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify(originals))).status,200);
 const meta=originals.map((a,i)=>({asset_key:a.asset_key,source_path:a.path,display_name:paths[i][1]+' '+i,project:paths[i][1],series:'',companies:paths[i][2],people_filmed:'',candidate_people:'',project_people:'',videographer:'',location:'',content_type:'',production_stage:'',recording_date:'',keywords:'',review_status:'automatic',evidence:'fixture'}));
 assert.equal((await (await call('/api/import-metadata','POST',bearer,JSON.stringify(meta))).json()).applied,7);
 const get=async (endpoint,p)=>{const res=await call(endpoint+'?'+new URLSearchParams(p));assert.equal(res.status,200);return res.json()};
 assert.equal((await call('/api/collections?collection=company&name=3t','GET',null)).status,401);
 assert.equal((await call('/api/directory?kind=company','GET',null)).status,401);
 assert.equal((await call('/api/collections?collection=__proto__&name=3t')).status,400);
 assert.equal((await call('/api/assets?collection=company&name=3t&folder=/Energy/Other')).status,400);
 const c=await get('/api/collections',{collection:'company',name:'3T'});
 assert.equal(c.total,2);assert.equal(c.groups.length,2);
 assert.equal(c.groups.reduce((n,g)=>n+g.count,0),2);
 const leaf=await get('/api/collections',{collection:'company',name:'3t',folder:c.groups[0].path});
 assert.equal(leaf.direct_count,1);assert.equal(leaf.groups.length,0);
 assert.equal((await get('/api/assets',{collection:'company',name:'3t',folder:c.groups[0].path,direct:'1'})).total,1);
 const event=await get('/api/collections',{collection:'project',name:'ADIPEC 2026'});
 assert.equal(event.total,4);assert.equal(event.direct_count,1);assert.equal(event.groups.length,2);
 const extra=event.groups.find(g=>g.label==='Extra');
 assert.equal(extra.count,2);
 const nested=await get('/api/collections',{collection:'project',name:'ADIPEC 2026',folder:extra.path});
 assert.equal(nested.direct_count,1);assert.equal(nested.groups[0].label,'Nested');assert.equal(nested.groups[0].count,1);
 const dir=await get('/api/directory',{kind:'company',q:'3t'});
 assert.equal(dir.items.find(i=>i.label.toLowerCase()==='3t').count,2);
 assert.equal(dir.items.find(i=>i.label==='3Tools').count,1);
 // Preserve existing thumbnail references and never elevate read-only secret.
 db.prepare("UPDATE assets SET thumbnail_key='fixture.jpg',thumbnail_sha256='fixture' WHERE asset_key=?").run(meta[0].asset_key);
 const edit={asset_key:meta[0].asset_key,source_path:meta[0].source_path,expected_evidence:'fixture',changes:{people_filmed:'Example Person',companies:'Example Company'},append_fields:['companies','people_filmed'],confirm_people:false};
 const post=(e,auth=bearer)=>call('/api/edit-metadata','POST',auth,JSON.stringify([e]));
 assert.equal((await post(edit,basic)).status,401);
 assert.equal((await post(edit)).status,400);
 edit.confirm_people=true;
 assert.deepEqual(await (await post(edit)).json(),{accepted:1,applied:1,skipped:0});
 assert.equal((await post(edit)).status,409);
 const edited=(await get('/api/assets',{q:meta[0].asset_key,status:'all'})).items[0];
 assert.equal(edited.companies,'3t; Example Company');
 assert.equal(edited.people_filmed,'Example Person');
 assert.equal(edited.review_status,'verified');
 assert.ok(edited.thumbnail_url);assert.equal(edited.path,meta[0].source_path);
 assert.equal((await (await call('/api/import-metadata','POST',bearer,JSON.stringify([meta[0]]))).json()).applied,0);
 assert.equal((await get('/api/directory',{kind:'person',q:'Example Person'})).total,1);
});

test('remove exact tags in bulk without disturbing other fields or reintroducing them automatically',async()=>{
 const paths=['/Energy/EFWD/Studio Records/07 September/CCL/a.mp4','/Energy/EFWD/Studio Records/07 September/CCL/b.mp4'];
 const originals=paths.map((path,i)=>({...row,asset_key:'demo.example/9:'+i,file_id:'9:'+i,path,direct_link:'lucid://demo.example/file/9:'+i+'/'+path.split('/').at(-1)}));
 assert.equal((await call('/api/import','POST',bearer,JSON.stringify(originals))).status,200);
 const meta=originals.map((a,i)=>({asset_key:a.asset_key,source_path:a.path,display_name:'07 September clip '+i,project:i?'Other project':'07 September',series:'Studio Records',companies:'CCL; CCL Group',people_filmed:'',candidate_people:'',project_people:'',videographer:'',location:'',content_type:'Interview',production_stage:'',recording_date:'2026-09-07',keywords:'',review_status:'automatic',evidence:'fixture'}));
 assert.equal((await (await call('/api/import-metadata','POST',bearer,JSON.stringify(meta))).json()).applied,2);
 const edits=meta.map(m=>({asset_key:m.asset_key,source_path:m.source_path,expected_evidence:'fixture',changes:{},remove_tags:{project:['07 september']}}));
 const post=(records,auth=bearer)=>call('/api/edit-metadata','POST',auth,JSON.stringify(records));
 assert.equal((await post(edits,basic)).status,401);
 assert.equal((await post([{...edits[0],remove_tags:{asset_key:['demo.example/9:0']}}])).status,400);
 assert.deepEqual(await (await post(edits)).json(),{accepted:2,applied:1,skipped:1});
 const first=db.prepare('SELECT * FROM asset_metadata WHERE asset_key=?').get(meta[0].asset_key);
 const second=db.prepare('SELECT * FROM asset_metadata WHERE asset_key=?').get(meta[1].asset_key);
 assert.equal(first.project,'');assert.equal(first.companies,'CCL; CCL Group');assert.equal(first.display_name,meta[0].display_name);assert.equal(first.review_status,'verified');
 assert.equal(second.project,'Other project');assert.equal(second.review_status,'automatic');
 assert.equal((await (await call('/api/import-metadata','POST',bearer,JSON.stringify([meta[0]]))).json()).applied,0);
 const removeCompany={...edits[0],expected_evidence:first.evidence,remove_tags:{companies:['ccl']}};
 assert.equal((await (await post([removeCompany])).json()).applied,1);
 const after=db.prepare('SELECT * FROM asset_metadata WHERE asset_key=?').get(meta[0].asset_key);
 assert.equal(after.companies,'CCL Group');assert.equal(after.recording_date,'2026-09-07');
 assert.equal((await (await call('/api/collections?collection=project&name=07+September')).json()).total,0);
 assert.equal((await (await call('/api/collections?collection=company&name=CCL')).json()).total,1);
 assert.deepEqual(await (await post([{...removeCompany,expected_evidence:after.evidence}])).json(),{accepted:1,applied:0,skipped:1});
});

test('V1.3 snapshot, WNE allocation, manual provenance and conservative archive decisions',async()=>{
 const get=async(path,auth=basic)=>{const r=await call(path,'GET',auth);assert.equal(r.status,200);return r.json()};
 const post=(path,record,auth=bearer)=>call(path,'POST',auth,JSON.stringify(record));
 assert.equal((await call('/api/storage','GET',null)).status,401);
 assert.equal((await get('/api/storage')).snapshot,null);
 const now=new Date().toISOString(),old=new Date(Date.now()-210*86400000).toISOString(),oldDate=old.slice(0,10);
 const snap={scope:'/Energy',started_at:now,finished_at:now,errors:0,skipped_links:0,skipped_special:0,total_bytes:4000000000000,file_count:30,groups:[
  {path:'/Energy/Energy Voice/Project A',bytes:1000000000000,files:10,latest_modified:old,mp4_mov_bytes:500000000000,mp4_mov_files:5},
  {path:'/Energy/WNE/WNE 2026',bytes:1000000000000,files:10,latest_modified:old,mp4_mov_bytes:600000000000,mp4_mov_files:6},
  {path:'/Energy/Production',bytes:2000000000000,files:10,latest_modified:old,mp4_mov_bytes:0,mp4_mov_files:0}
 ]};
 assert.equal((await post('/api/import-storage',snap,basic)).status,401);
 assert.equal((await post('/api/import-storage',{...snap,total_bytes:1})).status,400);
 assert.equal((await (await post('/api/import-storage',snap)).json()).applied,true);
 assert.equal((await (await post('/api/import-storage',snap)).json()).applied,false);
 let s=await get('/api/storage');assert.equal(s.allocation,4500000000000);assert.equal(s.target,3600000000000);assert.equal(s.snapshot.total_bytes,4000000000000);assert.equal(s.snapshot.groups[1].reviewable,true);assert.equal(s.snapshot.groups[2].reviewable,false);
 const project={project_path:'/Energy/WNE/WNE 2026',lifecycle:'completed',completed_on:oldDate,last_added:'',last_access:'',coverage_since:'',no_access_confirmed:0,note:'',expected_revision:null};
 assert.equal((await post('/api/edit-archive-review',project,basic)).status,401);
 assert.equal((await (await post('/api/edit-archive-review',project)).json()).updated,true);
 s=await get('/api/storage');let g=s.snapshot.groups[1];assert.equal(g.decision.status,'needs_history');
 const confirmed={...project,last_added:oldDate,coverage_since:oldDate,no_access_confirmed:1,note:'Verified fixture records',expected_revision:g.review.revision};
 assert.equal((await post('/api/edit-archive-review',{...confirmed,note:''})).status,400);
 assert.equal((await (await post('/api/edit-archive-review',confirmed)).json()).updated,true);
 assert.equal((await post('/api/edit-archive-review',confirmed)).status,409);
 s=await get('/api/storage');assert.equal(s.snapshot.groups[1].decision.status,'priority');
 const fresh=new Date(Date.now()+1000).toISOString();
 assert.equal((await (await post('/api/import-storage',{...snap,finished_at:fresh,errors:1})).json()).applied,true);
 s=await get('/api/storage');assert.equal(s.snapshot.complete,false);assert.equal(s.snapshot.groups[1].decision.status,'needs_scan');
 const p={asset_key:'demo.example/9:0',source_path:'/Energy/EFWD/Studio Records/07 September/CCL/a.mp4',expected_revision:null,filmed_by:'Example Camera Operator',date_filmed:'2026-09-07',uploaded_by:'Example Uploader',date_added:'2026-09-08'};
 assert.equal((await post('/api/edit-provenance',p,basic)).status,401);
 assert.equal((await post('/api/edit-provenance',{...p,date_filmed:'2026-02-31'})).status,400);
 assert.equal((await (await post('/api/edit-provenance',p)).json()).updated,true);
 assert.equal((await post('/api/edit-provenance',p)).status,409);
 let a=(await get('/api/assets?status=all&q=Example+Uploader')).items[0];assert.equal(a.filmed_by,p.filmed_by);assert.equal(a.date_added,p.date_added);assert.equal(a.path,p.source_path);
});

test('V1.4 audit dates, UK day boundaries, date filters on directories and collection drilldowns',async()=>{
 const post=(records,auth=bearer)=>call('/api/import-audit-dates','POST',auth,JSON.stringify(records));
 const audit={asset_key:'demo.example/3:3',source_path:'/Energy/Energy Voice/ADIPEC 2026/Extra/d.mp4',created_us:Date.parse('2026-09-30T23:30:00Z')*1000};
 assert.equal((await post([audit],basic)).status,401);
 assert.equal((await post([{...audit,created_us:1790000000}])).status,400);
 assert.equal((await post([{...audit,source_path:'/Other/d.mp4'}])).status,400);
 assert.equal((await (await post([{...audit,asset_key:'demo.example/99:99'}])).json()).applied,0);
 assert.equal((await (await post([audit])).json()).applied,1);
 assert.equal((await (await post([audit])).json()).applied,0);
 const get=async p=>{const r=await call(p);assert.equal(r.status,200);return r.json()};
 assert.equal((await get('/api/assets?added_year=2026&added_month=10')).items[0].effective_date_added,'2026-10-01');
 assert.equal((await get('/api/collections?collection=project&name=ADIPEC+2026&added_year=2026&added_month=10')).total,1);
 assert.equal((await get('/api/directory?kind=project&added_year=2026&added_month=10')).items[0].label,'ADIPEC 2026');
 assert.equal((await get('/api/assets?added_year=2025')).total,0);
 assert.equal((await get('/api/assets?added_year=unknown')).items.some(r=>r.asset_key===audit.asset_key),false);
 assert.equal((await call('/api/assets?added_month=10')).status,400);
 assert.equal((await call('/api/assets?added_year=2026&added_month=13')).status,400);
 assert.ok((await get('/api/added-years')).years.includes('2026'));
 // Earlier historic creation wins; manual confirmation takes precedence.
 assert.equal((await (await post([{...audit,created_us:Date.parse('2025-12-25T12:00:00Z')*1000}])).json()).applied,1);
 assert.equal((await get('/api/assets?added_year=2025')).total,1);
 const manual={asset_key:audit.asset_key,source_path:audit.source_path,expected_revision:null,filmed_by:'',date_filmed:'',uploaded_by:'',date_added:'2026-05-01'};
 assert.equal((await call('/api/edit-provenance','POST',bearer,JSON.stringify(manual))).status,200);
 assert.equal((await get('/api/assets?added_year=2025')).total,0);
 const a=(await get('/api/assets?added_year=2026&added_month=05')).items[0];
 assert.equal(a.date_added,manual.date_added);assert.equal(a.audit_date_added,'2025-12-25');
});

test('V1.5 private homepage, date-only recency and validated list sorting',async()=>{
 const get=async p=>{const r=await call(p);assert.equal(r.status,200);return r.json()};
 assert.equal((await call('/api/home','GET',null)).status,401);
 const home=await get('/api/home');
 assert.ok(home.projects.length<=6);
 assert.equal(home.projects[0].label,'ADIPEC 2026');
 assert.equal(home.projects[0].last_added,'2026-05-01');
 assert.ok(!home.projects.some(p=>p.label==='3t' || p.label==='3T second shoot'));
 const dates=await get('/api/added-years');assert.ok(dates.counts.some(r=>r.year==='2026'&&r.count>=2));
 for(const sort of ['added_desc','added_asc']){
  const a=await get('/api/assets?status=all&sort='+sort);
  const known=a.items.map(r=>r.effective_date_added).filter(Boolean);
  assert.deepEqual(known,[...known].sort((x,y)=>sort==='added_desc'?y.localeCompare(x):x.localeCompare(y)));
  assert.ok(a.items.slice(known.length).every(r=>!r.effective_date_added));
 }
 assert.equal((await call('/api/assets?sort=constructor')).status,400);
 assert.equal((await call('/api/assets?sort=unknown')).status,400);
});
