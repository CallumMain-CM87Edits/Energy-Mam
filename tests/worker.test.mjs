import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from '../src/worker.js';
const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
function prep(sql){
 const statement=db.prepare(sql);
 return {bind(...args){return {first:async()=>statement.get(...args),all:async()=>({results:statement.all(...args)}),run:async()=>({meta:{changes:Number(statement.run(...args).changes)}})}},all:async()=>({results:statement.all()})};
}
const bucket=new Map();
const env={BROWSER_PASSWORD:'test-password',IMPORT_TOKEN:'test-import',DB:{prepare:prep,batch:async statements=>{for(const s of statements)await s.run()}},THUMBNAILS:{put:async(k,v)=>bucket.set(k,v),get:async k=>bucket.has(k)?{body:bucket.get(k)}:null},ASSETS:{fetch:async()=>new Response('HTML')}};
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
