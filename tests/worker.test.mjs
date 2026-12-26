import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../src/worker.js';
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/002_metadata.sql',import.meta.url),'utf8'));
db.exec(readFileSync(new URL('../migrations/002_metadata.sql',import.meta.url),'utf8'));
function prep(sql){
 const statement=db.prepare(sql);
 return {bind(...args){return {first:async()=>statement.get(...args),all:async()=>({results:statement.all(...args)}),run:async()=>({meta:{changes:Number(statement.run(...args).changes)}})}},all:async()=>({results:statement.all()})};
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
