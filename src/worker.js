import {ARCHIVE,brandFor,folderValid,safeScopedPath} from './scope.js';
import {storageWrites,handleStorage} from './storage.js';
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
 const brand=brandFor(path,filespace);
 if(!brand)throw Error('Path outside pilot scope');
 const filename=path.split('/').at(-1);
 let link;try{link=new URL(direct_link)}catch{throw Error('Invalid direct link')}
 if(link.protocol!=='lucid:'||link.host!==filespace||link.username||link.password|| (link.search&&link.search!=='?reveal=true')||link.hash||link.pathname.split('/').length!==4||link.pathname.split('/')[1]!=='file'||link.pathname.split('/')[2]!==file_id||decodeURIComponent(link.pathname.split('/').at(-1))!==filename)throw Error('Invalid direct link');
 if(!statuses.has(status)||typeof checked_at!=='string'||!Number.isFinite(Date.parse(checked_at)))throw Error('Invalid status or date');
 const duration=row.duration_seconds??null, size=row.size_bytes??null, modified=row.modified_ns==null?null:String(row.modified_ns);
 if(duration!==null&&(!Number.isFinite(duration)||duration<0))throw Error('Invalid duration');
 if(size!==null&&(!Number.isSafeInteger(size)||size<0))throw Error('Invalid size');
 if(modified!==null&&!/^\d{1,30}$/.test(modified))throw Error('Invalid modification timestamp');
 if(status==='created'&&(duration===null||duration<=15||size===null||modified===null))throw Error('Created record lacks eligible metadata');
 if(status==='short'&&(duration===null||duration>15))throw Error('Short record exceeds threshold');
 return {asset_key:row.asset_key,filespace,file_id,path,filename,brand,direct_link:(link.search='',link.toString()),status,duration_seconds:duration,size_bytes:size,modified_ns:modified,checked_at:new Date(checked_at).toISOString()};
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
 if(!safeScopedPath(r.source_path,host))throw Error('Invalid source path');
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
const ADDED_DATE="COALESCE(NULLIF(p.date_added,''),CASE WHEN a.filespace!='"+ARCHIVE+"' THEN ad.date_added END)";
const ASSET_FROM=' FROM assets a LEFT JOIN asset_metadata m ON m.asset_key=a.asset_key AND m.source_path=a.path LEFT JOIN asset_provenance p ON p.asset_key=a.asset_key AND p.source_path=a.path LEFT JOIN asset_audit_added ad ON ad.asset_key=a.asset_key';
const COLLECTION_FIELDS={
 company:'companies',project:'project',person:'people_filmed',candidate:'candidate_people',
 project_person:'project_people',content:'content_type'
};
const MULTI_COLLECTIONS=new Set(['company','person','candidate','project_person']);
const GENERIC_GROUPS=new Set(['daily edit','conferences','reporter videos','evol','evol live',
 'evol  riverside','in focus','efwd events','mega moment','editorial interviews','fwd thinking',
 'breaking news','studio records','stock images of ev team']);
function normalized(expr){return "replace(replace(lower("+expr+"),'Ø','ø'),'É','é')"}
function assetQuery(u){
 const p=u.searchParams,q=(p.get('q')||'').trim().slice(0,200),brand=p.get('brand')||'';
 const kind=p.get('collection')||'',name=(p.get('name')||'').trim(),folder=p.get('folder')||'',direct=p.get('direct')==='1';
 const status=p.get('status')||(kind?'all':'created');
 if(brand&&!['Energy Voice','E-FWD'].includes(brand)||status!=='all'&&!statuses.has(status))throw Error('Invalid filter');
 if((kind&&!Object.hasOwn(COLLECTION_FIELDS,kind))||Boolean(kind)!==Boolean(name)||name.length>512||(folder&&(!kind||!folderValid(folder)))||(direct&&!folder))throw Error('Invalid collection');
 const conditions=[],args=[];
 const source=p.get('source')||'';if(!['','active','archive'].includes(source))throw Error('Invalid location filter');
 if(source){conditions.push(source==='archive'?'a.filespace=?':'a.filespace!=?');args.push(ARCHIVE)}
 const year=p.get('added_year')||'',month=p.get('added_month')||'';
 if(year&&year!=='unknown'&&!/^\d{4}$/.test(year)||month&&(!/^0[1-9]$|^1[0-2]$/.test(month)||!/^\d{4}$/.test(year)))throw Error('Invalid added date filter');
 if(year==='unknown')conditions.push(ADDED_DATE+' IS NULL');
 else if(year){conditions.push('substr('+ADDED_DATE+',1,'+(month?7:4)+')=?');args.push(month?year+'-'+month:year)}

 if(brand){conditions.push('a.brand=?');args.push(brand)}
 if(status!=='all'){conditions.push('a.status=?');args.push(status)}
 if(p.get('hide_aux')==='1')conditions.push("COALESCE(m.production_stage,'') NOT IN ('Proxy','Obsolete')");
 const content=(p.get('content')||'').trim().slice(0,60);
 if(content){conditions.push('m.content_type=?');args.push(content)}
 if(kind){
  const field='m.'+COLLECTION_FIELDS[kind];
  // A semicolon-delimited label is matched as a complete token, not a substring.
  // json_array safely escapes quote/backslash characters before splitting.
  if(MULTI_COLLECTIONS.has(kind)){
   conditions.push("EXISTS(SELECT 1 FROM json_each(replace(json_array(COALESCE("+field+",'')),';','\",\"')) t WHERE "+normalized("trim(t.value)")+"=?)");
  }else conditions.push(normalized("trim("+field+")")+"=?");
  args.push(name.toLowerCase());
 }
 if(folder){
  conditions.push("substr(a.path,1,length(?)+1)=?||'/'");args.push(folder,folder);
  if(direct){conditions.push("instr(substr(a.path,length(?)+2),'/')=0");args.push(folder)}
 }
 const haystack=normalized("a.brand||' '||a.path||' '||a.file_id||' '||a.asset_key||' '||"+['display_name','project','series','companies','people_filmed','candidate_people','project_people','videographer','location','content_type','production_stage','recording_date','keywords'].map(k=>"COALESCE(m."+k+",'')").join("||' '||")+"||' '||COALESCE(p.filmed_by,'')||' '||COALESCE(p.uploaded_by,'')||' '||COALESCE(p.date_filmed,'')||' '||COALESCE("+ADDED_DATE+",'')");
 const tokens=q.toLowerCase().split(/\s+/).filter(Boolean).slice(0,12);
 for(const term of tokens){conditions.push("instr("+haystack+",?)>0");args.push(term)}
 return {kind,name,folder,direct,where:conditions.length?' WHERE '+conditions.join(' AND '):'',args};
}
// Physical project roots use the same convention as V1.1 enrichment.
// For companies, the known event folders are divided into individual shoots.
function projectRoot(path,splitEvent=false){
 const parts=path.split('/').slice(0,-1),offset=parts[1]==='Energy'?3:2,first=parts[offset]||'';
 const event=/^(?:ADIPEC|ONS)\s*\d{4}$/i.test(first);
 const grouping=GENERIC_GROUPS.has(first.toLowerCase())||(splitEvent&&event);
 return parts.slice(0,Math.min(parts.length,grouping?offset+2:offset+1)).join('/');
}
function thumbnail(row){return row.thumbnail_key?'/api/thumbnail/'+encodeURIComponent(row.asset_key):null}
function groupedCollection(rows,query){
 let effective=query.folder;
 if(!effective&&query.kind==='project'){
  const roots=new Set(rows.map(row=>projectRoot(row.path)));
  const shortest=[...roots].sort((a,b)=>a.length-b.length)[0];
  if(shortest&&[...roots].every(x=>x===shortest||x.startsWith(shortest+'/')))effective=shortest;
 }
 const map=new Map();let direct_count=0;
 const roots=!effective?new Set(rows.map(row=>projectRoot(row.path,true))):null;
 for(const row of rows){
  let key;
  if(effective){
   const rest=row.path.slice(effective.length+1),slash=rest.indexOf('/');
   if(slash<0){direct_count++;continue}
   key=effective+'/'+rest.slice(0,slash);
  }else {
   key=projectRoot(row.path,true);
   // If a collection has files at both an ancestor and its child, merge under
   // the ancestor so cards remain disjoint and their counts equal drill-down.
   const parts=key.split('/');
   for(let i=parts[1]==='Energy'?3:2;i<parts.length;i++){const ancestor=parts.slice(0,i).join('/');if(roots.has(ancestor)){key=ancestor;break}}
  }
  let g=map.get(key);
  if(!g){g={path:key,label:key.split('/').at(-1),brand:row.brand,filespace:row.filespace,count:0,previews:0,thumbnail_url:null};map.set(key,g)}
  g.count++;
  if(row.thumbnail_key){g.previews++;if(!g.thumbnail_url)g.thumbnail_url=thumbnail(row)}
 }
 const groups=[...map.values()].sort((a,b)=>a.label.localeCompare(b.label,'en',{numeric:true,sensitivity:'base'})||a.path.localeCompare(b.path));
 return {kind:query.kind,name:query.name,folder:query.folder,effective_folder:effective,direct_count,total:rows.length,groups};
}
const DIRECTORY_KINDS=new Set(['company','project','person','candidate','project_person']);
const EDIT_FIELDS=new Set(['display_name','project','series','companies','people_filmed','candidate_people','project_people','videographer','location','content_type','production_stage','recording_date','keywords']);
const APPEND_FIELDS=new Set(['companies','people_filmed','candidate_people','project_people','keywords']);
const REMOVE_FIELDS=new Set([...APPEND_FIELDS,'project','content_type','series','location','production_stage']);
const EDIT_UPSERT=`INSERT INTO asset_metadata(${META_FIELDS.join(',')})
 SELECT ${META_FIELDS.map(()=>'?').join(',')} WHERE EXISTS(SELECT 1 FROM assets a LEFT JOIN asset_metadata old ON old.asset_key=a.asset_key
 WHERE a.asset_key=? AND a.path=? AND ((old.asset_key IS NULL AND ? IS NULL) OR (old.source_path=a.path AND old.evidence IS ?)))
 ON CONFLICT(asset_key) DO UPDATE SET ${META_UPDATE_FIELDS.map(k=>k+'=excluded.'+k).join(',')}`;
function appendTags(old,value){
 const seen=new Set(),out=[];
 for(const item of (old+';'+value).split(';').map(v=>v.trim()).filter(Boolean)){
  const key=item.toLowerCase();if(!seen.has(key)){seen.add(key);out.push(item)}
 }
 return out.join('; ');
}
function removeTags(old,values,multi){
 const unwanted=new Set(values.map(v=>v.trim().toLowerCase()));
 if(!multi)return unwanted.has(old.trim().toLowerCase())?'':old;
 const labels=old.split(';').map(v=>v.trim()).filter(Boolean);
 const remaining=labels.filter(v=>!unwanted.has(v.toLowerCase()));
 return remaining.length===labels.length?old:remaining.join('; ');
}
async function editMetadata(req,env){
 if(Number(req.headers.get('Content-Length')||0)>300000)return reply({error:'Batch too large'},413);
 const raw=await req.text();if(raw.length>300000)return reply({error:'Batch too large'},413);
 let edits;
 try{
  edits=JSON.parse(raw);
  if(!Array.isArray(edits)||!edits.length||edits.length>20)throw Error('Expected 1–20 edits');
  if(new Set(edits.map(e=>e.asset_key)).size!==edits.length)throw Error('Duplicate asset key');
  for(const e of edits){
   if(!e||typeof e.asset_key!=='string'||!(/[a-z0-9.-]+\/\d+:\d+$/i.test(e.asset_key))||e.asset_key.length>180||typeof e.source_path!=='string'||!folderValid(e.source_path.slice(0,e.source_path.lastIndexOf('/'))))throw Error('Invalid asset identity or path');
   if(e.expected_evidence!==null&&(typeof e.expected_evidence!=='string'||e.expected_evidence.length>2048))throw Error('Missing review version; reload');
   if(!e.changes||typeof e.changes!=='object'||Array.isArray(e.changes))throw Error('Invalid edit fields');
   const removals=e.remove_tags??{};
   if(!removals||typeof removals!=='object'||Array.isArray(removals))throw Error('Invalid tag removals');
   let removeCount=0;
   for(const [k,values] of Object.entries(removals)){
    if(!REMOVE_FIELDS.has(k)||!Array.isArray(values)||!values.length||values.length>100||values.some(v=>typeof v!=='string'||!v.trim()||v.length>(META_LIMITS[k]||512)||/[\x00\r\n]/.test(v)))throw Error('Invalid removal field: '+k);
    removeCount+=values.length;
   }
   if(!Object.keys(e.changes).length&&!removeCount)throw Error('Choose fields or tags to edit');
   for(const [k,v] of Object.entries(e.changes)){
    if(!EDIT_FIELDS.has(k)||typeof v!=='string'||v.length>(META_LIMITS[k]||512)||/[\x00\r\n]/.test(v))throw Error('Invalid edit field: '+k);
   }
   if(e.changes.people_filmed&&e.confirm_people!==true)throw Error('Confirm that the named person appears in each selected clip');
   if(e.append_fields!==undefined&&(!Array.isArray(e.append_fields)||e.append_fields.some(k=>!APPEND_FIELDS.has(k))))throw Error('Invalid append fields');
  }
 }catch(e){return reply({error:e.message},400)}
 const existing=await Promise.all(edits.map(e=>env.DB.prepare('SELECT a.asset_key,a.path,a.filename,'+META_SELECT+' FROM assets a LEFT JOIN asset_metadata m ON m.asset_key=a.asset_key WHERE a.asset_key=?').bind(e.asset_key).first()));
 const records=[];
 try{
  for(let i=0;i<edits.length;i++){
   const e=edits[i],old=existing[i];
   if(!old||old.path!==e.source_path||(old.source_path&&old.source_path!==old.path)||(old.evidence??null)!==e.expected_evidence)return reply({error:'Asset moved or metadata changed; reload before editing',asset_key:e.asset_key},409);
   const r=Object.fromEntries(META_FIELDS.map(k=>[k,old[k]??'']));
   r.asset_key=e.asset_key;r.source_path=old.path;r.display_name=r.display_name||old.filename;
   for(const [k,v] of Object.entries(e.changes))r[k]=(e.append_fields||[]).includes(k)?appendTags(r[k],v):v.trim();
   let removed=false;
   for(const [k,values] of Object.entries(e.remove_tags||{})){
    const next=removeTags(r[k],values,APPEND_FIELDS.has(k));if(next!==r[k])removed=true;r[k]=next;
   }
   // Do not protect an untouched row merely because a selected label was absent.
   if(!Object.keys(e.changes).length&&!removed)continue;
   r.review_status='verified';
   // Evidence also provides an optimistic concurrency marker.
   r.evidence=(old.evidence||'').slice(0,1840)+'; Manual review '+new Date().toISOString()+' '+crypto.randomUUID();
   records.push({r:cleanMetadata(r),e});
  }
 }catch(e){return reply({error:e.message},400)}
 const results=records.length?await env.DB.batch(records.map(({r,e})=>env.DB.prepare(EDIT_UPSERT).bind(...META_FIELDS.map(k=>r[k]),r.asset_key,r.source_path,e.expected_evidence,e.expected_evidence))):[];
 const applied=results.reduce((n,r)=>n+(r.meta?.changes||0),0);
 return reply({accepted:edits.length,applied,skipped:edits.length-applied});
}
async function handler(req,env){
 const u=new URL(req.url), route=u.pathname;
 // All routes, including static files, pass through this gate.
 const write=route==='/api/import'||route==='/api/upload'||route==='/api/import-metadata'||route==='/api/edit-metadata'||route==='/api/import-audit-dates'||storageWrites.has(route);
 const auth=req.headers.get('Authorization')||'';
 if(write){
  if(!env.IMPORT_TOKEN||!await equal(auth,'Bearer '+env.IMPORT_TOKEN))return reply({error:'Unauthorized'},401);
 }else{
  if(!env.BROWSER_PASSWORD)return reply({error:'Pilot is locked until configured'},503);
  let decoded='';try{if(auth.startsWith('Basic '))decoded=atob(auth.slice(6))}catch{}
  if(!await equal(decoded,'mam:'+env.BROWSER_PASSWORD))return reply({error:'Authentication required'},401,{'WWW-Authenticate':'Basic realm="Private Media Library", charset="UTF-8"'});
 }
 if(storageWrites.has(route)&&req.method==='POST')return handleStorage(req,env,route,reply);
 if(route==='/api/storage'&&req.method==='GET')return handleStorage(req,env,route,reply);
 if(write&&req.method==='POST'&&route==='/api/edit-metadata')return editMetadata(req,env);
 if(write&&req.method==='POST'&&route==='/api/import-audit-dates'){
  if(Number(req.headers.get('Content-Length')||0)>300000)return reply({error:'Batch too large'},413);
  const raw=await req.text();if(raw.length>300000)return reply({error:'Batch too large'},413);
  let rows;try{
   rows=JSON.parse(raw);
   if(!Array.isArray(rows)||!rows.length||rows.length>25)throw Error('Expected 1–25 dates');
   const seen=new Set();
   for(const r of rows){
    if(!r||typeof r.asset_key!=='string'||typeof r.source_path!=='string'||!folderValid(r.source_path)||!(/\.(mov|mp4)$/i.test(r.source_path)))throw Error('Invalid audit media path');
    const [host,id,...extra]=r.asset_key.split('/');
    if(extra.length||!SAFE_HOST.test(host)||!SAFE_ID.test(id)||!safeScopedPath(r.source_path,host)||seen.has(r.asset_key))throw Error('Invalid or duplicate audit identity');
    seen.add(r.asset_key);
    if(!Number.isSafeInteger(r.created_us)||r.created_us<946684800000000||r.created_us>Date.now()*1000+86400000000)throw Error('Invalid audit timestamp');
   }
  }catch(e){return reply({error:e.message},400)}
  // A FileCreate observed for a stable ID may predate a rename. Require exact
  // current identity, not basename or filename matching. Never write provenance.
  const day=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'});
  const results=await env.DB.batch(rows.map(r=>{
   const parts=Object.fromEntries(day.formatToParts(new Date(Math.floor(r.created_us/1000))).map(p=>[p.type,p.value]));
   const date=parts.year+'-'+parts.month+'-'+parts.day;
   return env.DB.prepare(`INSERT INTO asset_audit_added(asset_key,created_us,date_added)
    SELECT asset_key,?,? FROM assets WHERE asset_key=?
    ON CONFLICT(asset_key) DO UPDATE SET created_us=excluded.created_us,date_added=excluded.date_added
    WHERE excluded.created_us<asset_audit_added.created_us`).bind(r.created_us,date,r.asset_key)
  }));
  const applied=results.reduce((n,r)=>n+(r.meta?.changes||0),0);
  return reply({accepted:rows.length,applied,skipped:rows.length-applied});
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
 if(route==='/api/home'){
  // Use eligible assets with an observed or confirmed upload date only.
  const label="trim(m.project)",date=ADDED_DATE;
  const {results}=await env.DB.prepare("SELECT MIN("+label+") AS label,MAX("+date+") AS last_added,COUNT(*) AS count,MIN(CASE WHEN a.thumbnail_key IS NOT NULL THEN a.asset_key END) AS preview_key"+ASSET_FROM+" WHERE a.status='created' AND "+label+"!='' AND "+date+" IS NOT NULL GROUP BY "+normalized(label)+" ORDER BY last_added DESC,label COLLATE NOCASE LIMIT 6").all();
  return reply({projects:results.map(r=>({label:r.label,last_added:r.last_added,count:r.count,thumbnail_url:r.preview_key?'/api/thumbnail/'+encodeURIComponent(r.preview_key):null}))});
 }
 if(route==='/api/added-years'){
  const {results}=await env.DB.prepare("SELECT substr("+ADDED_DATE+",1,4) AS year,COUNT(*) AS count"+ASSET_FROM+" GROUP BY year ORDER BY year DESC").all();
  return reply({years:results.filter(r=>r.year).map(r=>r.year),counts:results.filter(r=>r.year).map(r=>({year:r.year,count:r.count})),unknown:results.filter(r=>!r.year).reduce((n,r)=>n+r.count,0)});
 }
 if(route==='/api/stats'){
  const {results}=await env.DB.prepare("SELECT status,CASE WHEN filespace='archivelucid.dc-thomson' THEN 'archive' ELSE 'active' END AS source,COUNT(*) AS count,SUM(CASE WHEN thumbnail_key IS NOT NULL THEN 1 ELSE 0 END) AS previews FROM assets GROUP BY status,source").all();
  return reply({results});
 }
 if(route==='/api/directory'){
  const kind=u.searchParams.get('kind')||'',q=(u.searchParams.get('q')||'').trim().toLowerCase().slice(0,200);
  if(!DIRECTORY_KINDS.has(kind))return reply({error:'Invalid directory'},400);
  const v=new URL(u);v.searchParams.delete('q');if(!v.searchParams.has('status'))v.searchParams.set('status','all');
  let query;try{query=assetQuery(v);if(query.kind)throw Error('Invalid directory filter')}catch(e){return reply({error:e.message},400)}
  const field='m.'+COLLECTION_FIELDS[kind],multi=MULTI_COLLECTIONS.has(kind);
  const label=multi?'trim(t.value)':'trim('+field+')';
  const join=multi?" JOIN json_each(replace(json_array(COALESCE("+field+",'')),';','\",\"')) t":"";
  const where=query.where+(query.where?' AND ':' WHERE ')+label+"!=''"+(q?' AND instr('+normalized(label)+',?)>0':'');
  const args=[...query.args,...(q?[q]:[])];
  const grouped='SELECT MIN('+label+') AS label,COUNT(DISTINCT a.asset_key) AS count,MIN(CASE WHEN a.thumbnail_key IS NOT NULL THEN a.asset_key END) AS preview_key'+ASSET_FROM+join+where+' GROUP BY '+normalized(label);
  const page=Math.max(1,Math.min(1000,Number.parseInt(u.searchParams.get('page')||'1',10)||1)),limit=48;
  const [list,count]=await Promise.all([
   env.DB.prepare(grouped+' ORDER BY label COLLATE NOCASE LIMIT ? OFFSET ?').bind(...args,limit,(page-1)*limit).all(),
   env.DB.prepare('SELECT COUNT(*) AS total FROM ('+grouped+')').bind(...args).first()
  ]);
  return reply({kind,items:list.results.map(r=>({label:r.label,count:r.count,thumbnail_url:r.preview_key?'/api/thumbnail/'+encodeURIComponent(r.preview_key):null})),total:count.total,page,limit});
 }
 if(route==='/api/collections'){
  let query;try{query=assetQuery(u);if(!query.kind||query.direct)throw Error('Expected collection')}catch(e){return reply({error:e.message},400)}
  const {results}=await env.DB.prepare('SELECT a.path,a.asset_key,a.brand,a.filespace,a.thumbnail_key'+ASSET_FROM+query.where+' ORDER BY a.path,a.asset_key').bind(...query.args).all();
  return reply(groupedCollection(results,query));
 }
 if(route==='/api/assets'){
  let query;try{query=assetQuery(u)}catch(e){return reply({error:e.message},400)}
  const page=Math.max(1,Math.min(1000,Number.parseInt(u.searchParams.get('page')||'1',10)||1)),limit=48;
  const sorts={name:'COALESCE(m.display_name,a.filename) COLLATE NOCASE',added_desc:'('+ADDED_DATE+' IS NULL),'+ADDED_DATE+' DESC',added_asc:'('+ADDED_DATE+' IS NULL),'+ADDED_DATE+' ASC',duration_desc:'(a.duration_seconds IS NULL),a.duration_seconds DESC',size_desc:'(a.size_bytes IS NULL),a.size_bytes DESC'};
  const sort=u.searchParams.get('sort')||'name';
  if(!Object.hasOwn(sorts,sort))return reply({error:'Invalid sort'},400);
  const [list,count]=await Promise.all([env.DB.prepare('SELECT a.*,' +META_SELECT+',p.filmed_by,p.date_filmed,p.uploaded_by,p.date_added,ad.date_added AS audit_date_added,'+ADDED_DATE+' AS effective_date_added,p.updated_at AS provenance_revision'+ASSET_FROM+query.where+' ORDER BY '+sorts[sort]+',a.asset_key LIMIT ? OFFSET ?').bind(...query.args,limit,(page-1)*limit).all(),env.DB.prepare('SELECT COUNT(*) AS total'+ASSET_FROM+query.where).bind(...query.args).first()]);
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
