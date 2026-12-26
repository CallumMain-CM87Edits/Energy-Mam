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
