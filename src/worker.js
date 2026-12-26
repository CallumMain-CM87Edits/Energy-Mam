const MAX_IMAGE = 1024 * 1024;
const SAFE_HOST = /^[a-z0-9][a-z0-9.-]{0,127}$/i;
const SAFE_ID = /^\d{1,20}:\d{1,20}$/;
const SHA = /^[a-f0-9]{64}$/;
const statuses = new Set(['created','short','failed']);
const security = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'self'; img-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
function reply(data,status=200,extra={}){return new Response(JSON.stringify(data),{status,headers:{...security,'Content-Type':'application/json; charset=utf-8',...extra}})}
async function equal(a,b){
 if(typeof a!=='string'||typeof b!=='string'||!b) return false;
 const enc=new TextEncoder(); const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(a)),crypto.subtle.digest('SHA-256',enc.encode(b))]);
 const v=new Uint8Array(x),w=new Uint8Array(y);let diff=0;for(let i=0;i<v.length;i++)diff|=v[i]^w[i];return diff===0;
}
function clean(row){
 if(!row||typeof row!=='object')throw Error('Invalid record');
 const {filespace,file_id,path,direct_link,status,checked_at}=row;
 if(typeof filespace!=='string'||!SAFE_HOST.test(filespace)||typeof file_id!=='string'||!SAFE_ID.test(file_id)||row.asset_key!==filespace+'/'+file_id)throw Error('Invalid asset identity');
 if(typeof path!=='string'||path.length>4096||path.split('/').some(x=>x==='..'||x==='.')||path.includes('//')||!(/\.(mov|mp4)$/i.test(path)))throw Error('Invalid path');
 const brand=path.startsWith('/Energy/Energy Voice/')?'Energy Voice':path.startsWith('/Energy/EFWD/')?'E-FWD':null;
 if(!brand)throw Error('Path outside pilot scope');
 const filename=path.split('/').at(-1);
 let link;try{link=new URL(direct_link)}catch{throw Error('Invalid direct link')}
 if(link.protocol!=='lucid:'||link.host!==filespace||link.username||link.password||link.search||link.hash||link.pathname.split('/')[1]!=='file'||link.pathname.split('/')[2]!==file_id||decodeURIComponent(link.pathname.split('/').at(-1))!==filename)throw Error('Invalid direct link');
 if(!statuses.has(status)||typeof checked_at!=='string'||!Number.isFinite(Date.parse(checked_at)))throw Error('Invalid status or date');
 const duration=row.duration_seconds??null, size=row.size_bytes??null, modified=row.modified_ns==null?null:String(row.modified_ns);
 if(duration!==null&&(!Number.isFinite(duration)||duration<0))throw Error('Invalid duration');
 if(size!==null&&(!Number.isSafeInteger(size)||size<0))throw Error('Invalid size');
 if(modified!==null&&!/^\d{1,30}$/.test(modified))throw Error('Invalid modification timestamp');
 if(status==='created'&&(duration===null||duration<=15||size===null||modified===null))throw Error('Created record lacks eligible metadata');
 if(status==='short'&&(duration===null||duration>15))throw Error('Short record exceeds threshold');
 return {asset_key:row.asset_key,filespace,file_id,path,filename,brand,direct_link,status,duration_seconds:duration,size_bytes:size,modified_ns:modified,checked_at:new Date(checked_at).toISOString()};
}
const UPSERT=`INSERT INTO assets(asset_key,filespace,file_id,path,filename,brand,direct_link,status,duration_seconds,size_bytes,modified_ns,checked_at)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(asset_key) DO UPDATE SET path=excluded.path,filename=excluded.filename,brand=excluded.brand,direct_link=excluded.direct_link,status=excluded.status,duration_seconds=excluded.duration_seconds,size_bytes=excluded.size_bytes,modified_ns=excluded.modified_ns,checked_at=excluded.checked_at,
thumbnail_key=CASE WHEN excluded.status='created' AND assets.size_bytes=excluded.size_bytes AND assets.modified_ns=excluded.modified_ns THEN assets.thumbnail_key ELSE NULL END,
thumbnail_sha256=CASE WHEN excluded.status='created' AND assets.size_bytes=excluded.size_bytes AND assets.modified_ns=excluded.modified_ns THEN assets.thumbnail_sha256 ELSE NULL END
WHERE excluded.checked_at>=assets.checked_at`;
const META_FIELDS=['asset_key','source_path','display_name','project','series','companies','people_filmed','candidate_people','project_people','videographer','location','content_type','production_stage','recording_date','keywords','review_status','evidence'];
const META_LIMITS={asset_key:180,source_path:4096,display_name:1024,keywords:1024,evidence:2048,recording_date:10,review_status:20};
const metaStatuses=new Set(['automatic','needs_review','verified']);
function cleanMetadata(row){
 if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Invalid metadata record');
 const r={};
 for(const k of META_FIELDS){
  const v=row[k];
  if(typeof v!=='string'||v.length>(META_LIMITS[k]||512)||/[\x00\r\n]/.test(v))throw Error('Invalid metadata field: '+k);
  r[k]=v;
 }
 const [host,id,...extra]=r.asset_key.split('/');
 if(extra.length||!SAFE_HOST.test(host)||!SAFE_ID.test(id))throw Error('Invalid asset identity');
 if(!r.source_path.startsWith('/Energy/Energy Voice/')&&!r.source_path.startsWith('/Energy/EFWD/'))throw Error('Invalid source path');
 if(!r.display_name.trim()||!metaStatuses.has(r.review_status))throw Error('Invalid display name or review status');
 if(r.people_filmed&&r.review_status!=='verified')throw Error('Confirmed people require verified review status');
 if(r.recording_date&&!/^\d{4}-\d{2}-\d{2}$/.test(r.recording_date))throw Error('Invalid recording date');
 return r;
}
// Only update assets that still have the exact crawled path. A later manifest
// move/rename makes old metadata invisible until re-enriched. Automatic rows
// never replace verified metadata, even after a move; review a verified move.
const META_UPDATE_FIELDS=META_FIELDS.slice(1);
const META_UPSERT=`INSERT INTO asset_metadata(${META_FIELDS.join(',')})
 SELECT ${META_FIELDS.map(()=>'?').join(',')} WHERE EXISTS(SELECT 1 FROM assets WHERE asset_key=? AND path=?)
 ON CONFLICT(asset_key) DO UPDATE SET ${META_UPDATE_FIELDS.map(k=>k+'=excluded.'+k).join(',')}
 WHERE (asset_metadata.review_status!='verified' OR excluded.review_status='verified')
 AND (${META_UPDATE_FIELDS.map(k=>'asset_metadata.'+k+' IS NOT excluded.'+k).join(' OR ')})`;
const META_SELECT=META_UPDATE_FIELDS.map(k=>'m.'+k).join(',');
function decorate(row){return {...row,thumbnail_url:row.thumbnail_key?'/api/thumbnail/'+encodeURIComponent(row.asset_key):null}}
async function handler(req,env){
 const u=new URL(req.url), route=u.pathname;
 // All routes, including static files, pass through this gate.
 const write=route==='/api/import'||route==='/api/upload'||route==='/api/import-metadata';
 const auth=req.headers.get('Authorization')||'';
 if(write){
  if(!env.IMPORT_TOKEN||!await equal(auth,'Bearer '+env.IMPORT_TOKEN))return reply({error:'Unauthorized'},401);
 }else{
  if(!env.BROWSER_PASSWORD)return reply({error:'Pilot is locked until configured'},503);
  let decoded='';try{if(auth.startsWith('Basic '))decoded=atob(auth.slice(6))}catch{}
  if(!await equal(decoded,'mam:'+env.BROWSER_PASSWORD))return reply({error:'Authentication required'},401,{'WWW-Authenticate':'Basic realm="Private Media Library", charset="UTF-8"'});
 }
 if(write&&req.method==='POST'&&route==='/api/import'){
  if(Number(req.headers.get('Content-Length')||0)>300000)return reply({error:'Batch too large'},413);
  const raw=await req.text();if(raw.length>300000)return reply({error:'Batch too large'},413);
  let rows;try{rows=JSON.parse(raw);if(!Array.isArray(rows)||rows.length<1||rows.length>25)throw Error('Expected 1–25 records');rows=rows.map(clean)}catch(e){return reply({error:e.message},400)}
  await env.DB.batch(rows.map(r=>env.DB.prepare(UPSERT).bind(...Object.values(r))));
  return reply({accepted:rows.length});
 }
 if(write&&req.method==='POST'&&route==='/api/import-metadata'){
  if(Number(req.headers.get('Content-Length')||0)>300000)return reply({error:'Batch too large'},413);
  const raw=await req.text();if(raw.length>300000)return reply({error:'Batch too large'},413);
  let rows;try{rows=JSON.parse(raw);if(!Array.isArray(rows)||!rows.length||rows.length>25)throw Error('Expected 1–25 records');rows=rows.map(cleanMetadata);if(new Set(rows.map(r=>r.asset_key)).size!==rows.length)throw Error('Duplicate asset key')}catch(e){return reply({error:e.message},400)}
  const results=await env.DB.batch(rows.map(r=>env.DB.prepare(META_UPSERT).bind(...META_FIELDS.map(k=>r[k]),r.asset_key,r.source_path)));
  const applied=results.reduce((n,r)=>n+(r.meta?.changes||0),0);
  return reply({accepted:rows.length,applied,skipped:rows.length-applied});
 }
 if(write&&req.method==='PUT'&&route==='/api/upload'){
  const key=u.searchParams.get('asset'),hash=req.headers.get('X-Thumbnail-SHA256')||'', checked=u.searchParams.get('checked_at');
  if(!key||!SHA.test(hash)||!checked)return reply({error:'Invalid upload metadata'},400);
  const row=await env.DB.prepare('SELECT * FROM assets WHERE asset_key=?').bind(key).first();
  if(!row||row.status!=='created'||row.checked_at!==checked)return reply({error:'Import the current created manifest record first'},409);
  if(row.thumbnail_sha256===hash&&row.thumbnail_key){return reply({already_present:true})}
  const declared=Number(req.headers.get('Content-Length')||0);
  if(declared>MAX_IMAGE)return reply({error:'Thumbnail too large'},413);
  // Bound streamed body, including requests lacking Content-Length.
  const reader=req.body?.getReader();if(!reader)return reply({error:'Missing JPEG'},400);
  let total=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_IMAGE){await reader.cancel();return reply({error:'Thumbnail too large'},413)}chunks.push(value)}
  const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length}
  if(bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return reply({error:'Expected JPEG'},400);
  const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  if(actual!==hash)return reply({error:'Checksum mismatch'},400);
  const objectKey=row.filespace+'/'+row.file_id.replace(':','_')+'/'+hash+'.jpg';
  await env.THUMBNAILS.put(objectKey,bytes,{httpMetadata:{contentType:'image/jpeg'}});
  const changed=await env.DB.prepare('UPDATE assets SET thumbnail_key=?,thumbnail_sha256=? WHERE asset_key=? AND checked_at=? AND status=\'created\'').bind(objectKey,hash,key,checked).run();
  if(!changed.meta.changes)return reply({error:'Record changed during upload; retry'},409);
  return reply({uploaded:true});
 }
 if(write)return reply({error:'Method not allowed'},405);
 if(req.method!=='GET'&&req.method!=='HEAD')return reply({error:'Method not allowed'},405);
 if(route==='/api/stats'){
  const {results}=await env.DB.prepare('SELECT status,COUNT(*) AS count,SUM(CASE WHEN thumbnail_key IS NOT NULL THEN 1 ELSE 0 END) AS previews FROM assets GROUP BY status').all();
  return reply({results});
 }
 if(route==='/api/assets'){
  const q=(u.searchParams.get('q')||'').trim().slice(0,200),brand=u.searchParams.get('brand')||'',status=u.searchParams.get('status')||'created';
  if(brand&&!['Energy Voice','E-FWD'].includes(brand)||status!=='all'&&!statuses.has(status))return reply({error:'Invalid filter'},400);
  const page=Math.max(1,Math.min(1000,Number.parseInt(u.searchParams.get('page')||'1',10)||1)),limit=48;
  const conditions=[],args=[];
  if(brand){conditions.push('a.brand=?');args.push(brand)}
  if(status!=='all'){conditions.push('a.status=?');args.push(status)}
  const hide=u.searchParams.get('hide_aux')==='1';
  if(hide)conditions.push("COALESCE(m.production_stage,'') NOT IN ('Proxy','Obsolete')");
  const content=(u.searchParams.get('content')||'').trim().slice(0,60);
  if(content){conditions.push('m.content_type=?');args.push(content)}
  // Token AND across fields, case-insensitive incl Unicode via JS lower
  // (SQLite lower handles ASCII; explicitly normalize common Ø variants).
  const normalize=expr=>"replace(replace(lower("+expr+"),'Ø','ø'),'É','é')";
  const haystack=normalize("a.brand||' '||a.path||' '||a.file_id||' '||a.asset_key||' '||"+['display_name','project','series','companies','people_filmed','candidate_people','project_people','videographer','location','content_type','production_stage','recording_date','keywords'].map(k=>"COALESCE(m."+k+",'')").join("||' '||"));
  const tokens=q.toLowerCase().split(/\s+/).filter(Boolean).slice(0,12);
  for(const term of tokens){conditions.push("instr("+haystack+",?)>0");args.push(term)}
  const from=' FROM assets a LEFT JOIN asset_metadata m ON m.asset_key=a.asset_key AND m.source_path=a.path';
  const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
  const [list,count]=await Promise.all([env.DB.prepare('SELECT a.*,'+META_SELECT+from+where+' ORDER BY COALESCE(m.display_name,a.filename) COLLATE NOCASE,a.asset_key LIMIT ? OFFSET ?').bind(...args,limit,(page-1)*limit).all(),env.DB.prepare('SELECT COUNT(*) AS total'+from+where).bind(...args).first()]);
  return reply({items:list.results.map(decorate),total:count.total,page,limit});
 }
 if(route.startsWith('/api/thumbnail/')){
  const key=decodeURIComponent(route.slice('/api/thumbnail/'.length));
  const row=await env.DB.prepare('SELECT thumbnail_key FROM assets WHERE asset_key=? AND status=\'created\'').bind(key).first();
  if(!row?.thumbnail_key)return reply({error:'Not found'},404);
  const obj=await env.THUMBNAILS.get(row.thumbnail_key);if(!obj)return reply({error:'Not found'},404);
  return new Response(req.method==='HEAD'?null:obj.body,{headers:{...security,'Content-Type':'image/jpeg'}});
 }
 if(route.startsWith('/api/'))return reply({error:'Not found'},404);
 const response=await env.ASSETS.fetch(req);const headers=new Headers(response.headers);for(const [k,v] of Object.entries(security))headers.set(k,v);
 return new Response(response.body,{status:response.status,headers});
}
export default {async fetch(req,env){try{return await handler(req,env)}catch(e){return reply({error:'Request failed; inspect configuration and retry'},500)}}};
