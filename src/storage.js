import {ARCHIVE,safeScopedPath} from './scope.js';
// V1.3 storage and production provenance. Read-only with respect to LucidLink.
export const storageWrites=new Set(['/api/import-storage','/api/import-archive-storage','/api/edit-provenance','/api/edit-archive-review']);
const LIMIT=4_500_000_000_000, TARGET=3_600_000_000_000, DAY=86400000;
const GROUPS=new Set(['daily edit','conferences','reporter videos','evol','evol live','evol  riverside','in focus','efwd events','mega moment','editorial interviews','fwd thinking','breaking news','studio records','stock images of ev team']);
const LIFE=new Set(['unclassified','active','awaiting_approval','completed','keep_active','archive_approved','archived','cold']);
const P_FIELDS=['filmed_by','date_filmed','uploaded_by','date_added'];
const R_FIELDS=['lifecycle','completed_on','last_added','last_access','coverage_since','no_access_confirmed','note'];
const SAFE_KEY=/^[a-z0-9][a-z0-9.-]{0,127}\/\d{1,20}:\d{1,20}$/i;
function safePath(p){return typeof p==='string'&&p.length<=4096&&!/[\x00\r\n]/.test(p)&&!p.endsWith('/')&&!p.includes('//')&&!p.split('/').some(x=>x==='.'||x==='..')&&(p==='/Energy'||p.startsWith('/Energy/'))}
function validDate(s){return s===''||(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s)}
function validStamp(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s}
function safeNum(n){return Number.isSafeInteger(n)&&n>=0}
function string(s,max=512){return typeof s==='string'&&s.length<=max&&!/[\x00\r\n]/.test(s)}
function pilotProject(p){
 if(!safePath(p))return false;
 const v=p.split('/');
 if(v[2]!=='Energy Voice'&&v[2]!=='EFWD'&&v[2]!=='WNE')return false;
 return GROUPS.has((v[3]||'').toLowerCase())?v.length===5:v.length===4;
}
function scanGroup(p){
 if(!safePath(p))return false;
 const v=p.split('/');
 if(v.length<=3)return true;
 if(v[2]!=='Energy Voice'&&v[2]!=='EFWD'&&v[2]!=='WNE')return false;
 return v.length===4||(v.length===5&&GROUPS.has(v[3].toLowerCase()));
}
function cleanSnapshot(s){
 if(!s||s.scope!=='/Energy'||!validStamp(s.started_at)||!validStamp(s.finished_at)||s.started_at>s.finished_at||Date.parse(s.finished_at)>Date.now()+300000)throw Error('Invalid scan dates or scope');
 for(const k of ['errors','skipped_links','skipped_special','total_bytes','file_count'])if(!safeNum(s[k]))throw Error('Invalid scan count');
 if(!Array.isArray(s.groups)||s.groups.length>3000)throw Error('Invalid groups');
 const seen=new Set();let bytes=0,files=0;const groups=[];
 for(const g of s.groups){
  if(!g||!scanGroup(g.path)||seen.has(g.path)||!validStamp(g.latest_modified))throw Error('Invalid or duplicate storage group');
  for(const k of ['bytes','files','mp4_mov_bytes','mp4_mov_files'])if(!safeNum(g[k]))throw Error('Invalid group counts');
  if(!g.files||g.mp4_mov_bytes>g.bytes||g.mp4_mov_files>g.files)throw Error('Invalid media subtotal');
  seen.add(g.path);bytes+=g.bytes;files+=g.files;
  groups.push({path:g.path,bytes:g.bytes,files:g.files,latest_modified:g.latest_modified,mp4_mov_bytes:g.mp4_mov_bytes,mp4_mov_files:g.mp4_mov_files});
 }
 if(bytes!==s.total_bytes||files!==s.file_count||!safeNum(bytes)||!safeNum(files))throw Error('Totals do not reconcile');
 // Empty scan is never a valid capacity estimate for a populated pilot.
 if(!files&&!s.errors)throw Error('Empty scan: verify the mounted folder');
 return {scope:'/Energy',started_at:s.started_at,finished_at:s.finished_at,errors:s.errors,skipped_links:s.skipped_links,skipped_special:s.skipped_special,total_bytes:bytes,file_count:files,groups};
}
function archiveDecision(g,r,s,now=Date.now()){
 if(!pilotProject(g.path))return {status:'unclassified_scope',reason:'Storage-only grouping; classify the project first'};
 if(!r||r.lifecycle==='unclassified')return {status:'needs_classification',reason:'Project lifecycle not reviewed'};
 if(['keep_active','active','awaiting_approval'].includes(r.lifecycle))return {status:'keep_active',reason:'Project is active, awaiting approval or protected'};
 if(['archive_approved','archived','cold'].includes(r.lifecycle))return {status:'manual_status',reason:'Recorded lifecycle only; no transfer performed'};
 if(s.errors||s.skipped_links||s.skipped_special||now-Date.parse(s.finished_at)>2*DAY)return {status:'needs_scan',reason:'Incomplete or stale storage snapshot'};
 const days=(v)=>v?(now-Date.parse(v))/DAY:-Infinity;
 if(!r.completed_on||days(r.completed_on)<90||days(g.latest_modified)<90)return {status:'recent',reason:'Completed or modified less than 90 days ago, or completion date missing'};
 if(!r.last_added||!r.coverage_since||(!r.last_access&&!r.no_access_confirmed))return {status:'needs_history',reason:'Verified upload or meaningful-access history missing'};
 if(days(r.last_added)<90||days(r.coverage_since)<90||(r.last_access&&days(r.last_access)<90))return {status:'recent',reason:'Recent upload/access or less than 90 days of verified coverage'};
 const quiet= Math.min(days(r.completed_on),days(g.latest_modified),days(r.last_added),days(r.coverage_since),r.last_access?days(r.last_access):Infinity);
 return quiet>=180?{status:'priority',reason:'At least 180 days across all recorded conditions; manual review'}:{status:'candidate',reason:'At least 90 days across all recorded conditions; manual review'};
}
async function jsonBody(req,max){
 if(Number(req.headers.get('Content-Length')||0)>max)throw Error('Request too large');
 const text=await req.text();if(new TextEncoder().encode(text).length>max)throw Error('Request too large');
 return JSON.parse(text);
}
export async function handleStorage(req,env,route,reply){
 if(route==='/api/import-archive-storage'){
  let s;try{
   const raw=await jsonBody(req,8000);
   if(!raw||raw.filespace!==ARCHIVE||!validStamp(raw.started_at)||!validStamp(raw.finished_at)||raw.started_at>raw.finished_at||Date.parse(raw.finished_at)>Date.now()+300000||!Array.isArray(raw.groups)||raw.groups.length!==2)throw Error('Invalid archive snapshot');
   const paths=new Set(['/Energy Voice','/EFWD']);const groups=[];
   for(const g of raw.groups){
    if(!g||!paths.delete(g.path))throw Error('Invalid archive root');
    const item={path:g.path};for(const k of ['files','bytes','errors','skipped_links','skipped_special']){if(!safeNum(g[k]))throw Error('Invalid archive total');item[k]=g[k]}
    groups.push(item);
   }
   s={filespace:ARCHIVE,started_at:raw.started_at,finished_at:raw.finished_at,groups};
   for(const k of ['files','bytes','errors','skipped_links','skipped_special']){s[k]=groups.reduce((n,g)=>n+g[k],0);if(!safeNum(s[k]))throw Error('Invalid aggregate')}
   if(!s.files&&!s.errors)throw Error('Empty archive; verify mount');
  }catch(e){return reply({error:e.message},400)}
  const out=await env.DB.prepare('INSERT INTO archive_storage_snapshot(filespace,finished_at,payload_json) VALUES(?,?,?) ON CONFLICT(filespace) DO UPDATE SET finished_at=excluded.finished_at,payload_json=excluded.payload_json WHERE excluded.finished_at>archive_storage_snapshot.finished_at').bind(ARCHIVE,s.finished_at,JSON.stringify(s)).run();
  return reply({applied:out.meta.changes===1,files:s.files,bytes:s.bytes});
 }
 if(route==='/api/import-storage'){
  let s;try{s=cleanSnapshot(await jsonBody(req,500000))}catch(e){return reply({error:e.message},400)}
  const out=await env.DB.prepare("INSERT INTO storage_snapshot(scope,finished_at,payload_json) VALUES(?,?,?) ON CONFLICT(scope) DO UPDATE SET finished_at=excluded.finished_at,payload_json=excluded.payload_json WHERE excluded.finished_at>storage_snapshot.finished_at").bind(s.scope,s.finished_at,JSON.stringify(s)).run();
  return reply({applied:out.meta.changes===1,files:s.file_count,bytes:s.total_bytes});
 }
 if(route==='/api/edit-provenance'){
  let p;try{
   p=await jsonBody(req,8000);
   if(!p||!SAFE_KEY.test(p.asset_key)||!safeScopedPath(p.source_path,p.asset_key.split('/')[0])||!(p.expected_revision===null||string(p.expected_revision,100)))throw Error('Invalid asset or revision');
   for(const k of P_FIELDS)if(!string(p[k],k.startsWith('date_')?10:512)||(k.startsWith('date_')&&!validDate(p[k])))throw Error('Invalid '+k);
   if(P_FIELDS.filter(k=>k.startsWith('date_')).some(k=>p[k]&&Date.parse(p[k])>Date.now()))throw Error('Date cannot be in the future');
  }catch(e){return reply({error:e.message},400)}
  const r=await env.DB.prepare("SELECT a.path,p.source_path,p.updated_at FROM assets a LEFT JOIN asset_provenance p ON p.asset_key=a.asset_key WHERE a.asset_key=?").bind(p.asset_key).first();
  if(!r||r.path!==p.source_path||(r.source_path&&r.source_path!==r.path)||(r.updated_at??null)!==p.expected_revision)return reply({error:'Asset moved or provenance changed; refresh before editing'},409);
  const rev=new Date().toISOString()+' '+crypto.randomUUID();
  const out=await env.DB.prepare("INSERT INTO asset_provenance(asset_key,source_path,filmed_by,date_filmed,uploaded_by,date_added,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM assets a LEFT JOIN asset_provenance p ON p.asset_key=a.asset_key WHERE a.asset_key=? AND a.path=? AND ((p.asset_key IS NULL AND ? IS NULL) OR (p.source_path=a.path AND p.updated_at IS ?))) ON CONFLICT(asset_key) DO UPDATE SET filmed_by=excluded.filmed_by,date_filmed=excluded.date_filmed,uploaded_by=excluded.uploaded_by,date_added=excluded.date_added,updated_at=excluded.updated_at").bind(p.asset_key,p.source_path,...P_FIELDS.map(k=>p[k].trim()),rev,p.asset_key,p.source_path,p.expected_revision,p.expected_revision).run();
  if(!out.meta.changes)return reply({error:'Record changed; refresh and retry'},409);
  return reply({updated:true});
 }
 if(route==='/api/edit-archive-review'){
  let r;try{
   r=await jsonBody(req,8000);
   if(!r||!pilotProject(r.project_path)||!LIFE.has(r.lifecycle)||!(r.expected_revision===null||string(r.expected_revision,100))||!string(r.note,1000)||![0,1].includes(r.no_access_confirmed))throw Error('Invalid project review');
   for(const k of ['completed_on','last_added','last_access','coverage_since'])if(!string(r[k],10)||!validDate(r[k])||(r[k]&&Date.parse(r[k])>Date.now()))throw Error('Invalid or future review date: '+k);
   if(r.no_access_confirmed&&(!r.coverage_since||r.last_access))throw Error('No-access confirmation needs coverage start and blank last access');
   if((r.coverage_since||r.last_access||r.no_access_confirmed)&&!r.note.trim())throw Error('Record the source of verified access history in the note');
  }catch(e){return reply({error:e.message},400)}
  const snap=await env.DB.prepare("SELECT payload_json FROM storage_snapshot WHERE scope='/Energy'").first();
  if(!snap||!JSON.parse(snap.payload_json).groups.some(g=>g.path===r.project_path))return reply({error:'Project is not in the current storage snapshot'},409);
  const rev=new Date().toISOString()+' '+crypto.randomUUID();
  const out=await env.DB.prepare("INSERT INTO archive_review(project_path,lifecycle,completed_on,last_added,last_access,coverage_since,no_access_confirmed,note,revision) SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM archive_review WHERE project_path=?) AND ? IS NULL OR EXISTS(SELECT 1 FROM archive_review WHERE project_path=? AND revision IS ?) ON CONFLICT(project_path) DO UPDATE SET lifecycle=excluded.lifecycle,completed_on=excluded.completed_on,last_added=excluded.last_added,last_access=excluded.last_access,coverage_since=excluded.coverage_since,no_access_confirmed=excluded.no_access_confirmed,note=excluded.note,revision=excluded.revision").bind(r.project_path,...R_FIELDS.map(k=>r[k]),rev,r.project_path,r.expected_revision,r.project_path,r.expected_revision).run();
  if(!out.meta.changes)return reply({error:'Project review changed; refresh before saving'},409);
  return reply({updated:true});
 }
 if(route==='/api/storage'){
  const [snap,indexed,reviews,archive_indexed,archiveSnap]=await Promise.all([
   env.DB.prepare("SELECT payload_json FROM storage_snapshot WHERE scope='/Energy'").first(),
   env.DB.prepare("SELECT COUNT(*) AS files,COALESCE(SUM(size_bytes),0) AS bytes,SUM(CASE WHEN size_bytes IS NULL THEN 1 ELSE 0 END) AS unknown_sizes FROM assets WHERE filespace NOT IN ('demo.invalid','archivelucid.dc-thomson')").first(),
   env.DB.prepare("SELECT * FROM archive_review").all(),
   env.DB.prepare("SELECT COUNT(*) AS files,COALESCE(SUM(size_bytes),0) AS bytes,SUM(CASE WHEN size_bytes IS NULL THEN 1 ELSE 0 END) AS unknown_sizes FROM assets WHERE filespace=?").bind(ARCHIVE).first(),
   env.DB.prepare("SELECT payload_json FROM archive_storage_snapshot WHERE filespace=?").bind(ARCHIVE).first()
  ]);
  const s=snap?JSON.parse(snap.payload_json):null;
  const archive_snapshot=archiveSnap?JSON.parse(archiveSnap.payload_json):null;
  if(archive_snapshot){archive_snapshot.complete=!(archive_snapshot.errors||archive_snapshot.skipped_links||archive_snapshot.skipped_special);archive_snapshot.stale=Date.now()-Date.parse(archive_snapshot.finished_at)>2*DAY;}
  if(!s)return reply({allocation:LIMIT,target:TARGET,indexed,archive_indexed,archive_snapshot,snapshot:null});
  const byPath=new Map(reviews.results.map(x=>[x.project_path,x]));
  const rows=s.groups.map(g=>({...g,reviewable:pilotProject(g.path),review:byPath.get(g.path)||null,decision:archiveDecision(g,byPath.get(g.path),s)}));
  const complete=!(s.errors||s.skipped_links||s.skipped_special)||false,stale=Date.now()-Date.parse(s.finished_at)>2*DAY;
  return reply({allocation:LIMIT,target:TARGET,indexed,archive_indexed,archive_snapshot,snapshot:{...s,groups:rows,complete,stale}});
 }
 return reply({error:'Not found'},404);
}
