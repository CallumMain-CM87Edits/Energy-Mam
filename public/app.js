const $=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat('en-GB');
let page=1, controller, timer;
let route=null;
const selection=new Map();let visibleAssets=[],editing=[],saving=false;
function stored(key,fallback){try{return localStorage.getItem(key)||fallback}catch{return fallback}}
function remember(key,value){try{localStorage.setItem(key,value)}catch{}}
let layout=stored('mam-layout','gallery')==='list'?'list':'gallery';
let theme=stored('mam-theme',matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
function applyTheme(){document.documentElement.dataset.theme=theme==='dark'?'dark':'light';$('theme-toggle').textContent=theme==='dark'?'Light mode':'Dark mode';$('theme-toggle').setAttribute('aria-label','Switch to '+(theme==='dark'?'light':'dark')+' mode')}
$('theme-toggle').addEventListener('click',()=>{theme=theme==='dark'?'light':'dark';remember('mam-theme',theme);applyTheme()});applyTheme();
function dateLabel(value){if(!value)return 'Unknown date';const d=new Date(value+'T12:00:00Z');return Number.isNaN(d.getTime())?'Unknown date':new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/London'}).format(d)}

function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=text;return node}
function duration(n){if(n==null)return '–';const sec=Math.floor(n);return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')}
function bytes(n){if(n==null)return 'Unknown size';return n>=1e9?(n/1e9).toFixed(1)+' GB':(n/1e6).toFixed(1)+' MB'}
async function copy(value){try{await navigator.clipboard.writeText(value);$('notice').textContent='LucidLink link copied.'}catch{$('notice').textContent='Copy unavailable; use Open file.'}}
function splitTags(s){return (s||'').split(';').map(x=>x.trim()).filter(Boolean)}
function linkWithFilters(p, f, preserveSearch=false){
 for(const k of ['brand','source','status','content','hide_aux','added_year','added_month','sort'])if(f[k]&&!(k==='hide_aux'&&f[k]==='0')&&!(k==='sort'&&f[k]==='name'))p.set(k,f[k]);
 if(preserveSearch&&f.q)p.set('q',f.q);
 return '#'+p.toString();
}
function collectionHref(kind,name,folder='',all=false){
 const p=new URLSearchParams({collection:kind,name});
 if(folder)p.set('folder',folder);if(all)p.set('view','all');
 const same=route?.kind===kind&&route?.name===name;
 return linkWithFilters(p,filters(),same);
}
const collectionTypes={company:'Company',project:'Project / event',person:'Person (reviewed)',candidate:'Possible person (unverified)',project_person:'Project person (unverified)',content:'Content type'};
function readRoute(){
 const p=new URLSearchParams(location.hash.slice(1)),directory=p.get('directory'),kind=p.get('collection'),name=p.get('name');
 if(p.get('view')==='storage')return {storage:true};
 if(p.get('view')==='assets')return {assets:true};
 if(['company','project','person','candidate','project_person'].includes(directory))return {directory};
 if(!Object.hasOwn(collectionTypes,kind)||!name)return null;
 return {kind,name,folder:p.get('folder')||'',all:p.get('view')==='all'};
}
function tagList(a){
 const tags=el('div','asset-tags'),seen=new Set();
 const add=(value,cls,kind,label=value)=>{
  if(!value)return;
  const key=kind+'|'+value.toLowerCase();
  if(seen.has(key))return;seen.add(key);
  const link=el('a','asset-tag '+cls,label);
  link.href=collectionHref(kind,value);link.title='Browse '+label;tags.append(link);
 };
 for(const c of splitTags(a.companies))add(c,'company-tag','company');
 for(const p of splitTags(a.people_filmed))add(p,'person-tag','person');
 if(!a.people_filmed)for(const p of splitTags(a.candidate_people))add(p,'candidate-tag','candidate','Unverified: '+p);
 if(!a.people_filmed&&!a.candidate_people&&['Interview','Podcast','Staff footage'].includes(a.content_type)){
  for(const p of splitTags(a.project_people))add(p,'candidate-tag','project_person','Project person: '+p);
 }
 // Avoid repeating a company label as a project tag; the company page still
 // exposes the distinct project folders underneath it.
 if(!splitTags(a.companies).some(c=>c.toLowerCase()===(a.project||'').toLowerCase()))add(a.project,'project-tag','project');
 add(a.content_type,'content-tag','content');return tags;
}
function storageLabel(a){return a.filespace==='archivelucid.dc-thomson'?'Archive':'Active'}
function details(a){
 const fields=[['Original filename',a.filename],['LucidLink file ID',a.file_id],['Storage location',storageLabel(a)],['Filespace',a.filespace],['Folder path',a.path],['Filmed by (confirmed)',a.filmed_by],['Date filmed (confirmed)',a.date_filmed],['Uploaded by (confirmed)',a.uploaded_by],['Date added to LucidLink (confirmed)',a.date_added],[storageLabel(a)==='Archive'?'Archive creation date (audit)':'Date added to LucidLink (audit creation)',a.audit_date_added],['Company associations',a.companies],['People filmed (reviewed)',a.people_filmed],['Named video candidates (unverified)',a.candidate_people],['Project people (unverified)',a.project_people],['Project',a.project],['Series',a.series],['Videographer (folder inferred)',a.videographer],['Location (folder inferred)',a.location],['Recording date (filename inferred)',a.recording_date],['Content type',a.content_type],['Production stage',a.production_stage],['Keywords',a.keywords],['Metadata review',a.review_status==='verified'?'Verified':a.review_status==='needs_review'?'Needs review':a.review_status?'Automatic':'Not enriched'],['Evidence',a.evidence]];
 const d=el('details','asset-details'),summary=el('summary',null,'File details');
 const list=el('dl');
 for(const [label,value] of fields)if(value){list.append(el('dt',null,label),el('dd',null,value))}
 d.append(summary,list);return d;
}
function assetPreview(a){
 const thumb=el('div','thumb'),placeholder=el('span','placeholder','No preview available');thumb.append(placeholder);
 if(a.thumbnail_url){const img=el('img');img.alt='';img.loading='lazy';img.decoding='async';img.src=a.thumbnail_url;img.addEventListener('load',()=>placeholder.remove());img.addEventListener('error',()=>img.remove());thumb.prepend(img)}
 if(a.duration_seconds!=null)thumb.append(el('span','duration',duration(a.duration_seconds)));return thumb;
}
function assetActions(a){
 const actions=el('div','actions'),open=el('a',null,'Open file'),folder=el('a','folder-link','Open folder'),cp=el('button',null,'Copy link');
 open.href=a.direct_link;try{const u=new URL(a.direct_link);u.searchParams.set('reveal','true');folder.href=u.toString()}catch{folder.removeAttribute('href');folder.setAttribute('aria-disabled','true')}
 cp.type='button';cp.addEventListener('click',()=>copy(a.direct_link));actions.append(open,folder,cp);return actions;
}
function assetControls(a){
 const controls=el('div','asset-manage'),check=el('input'),label=el('label'),edit=el('button','edit-link','Edit metadata');
 check.type='checkbox';check.className='asset-select';check.setAttribute('aria-label','Select '+a.filename);
 check.checked=selection.has(a.asset_key);check.addEventListener('change',()=>{if(check.checked)selection.set(a.asset_key,a);else selection.delete(a.asset_key);selectionChanged()});
 label.append(check,document.createTextNode('Select'));edit.type='button';edit.addEventListener('click',()=>openEditor([a]));const provenance=el('button','edit-link','Production info');provenance.type='button';provenance.addEventListener('click',()=>openProvenance(a));controls.append(label,edit,provenance);return controls;
}
function assetStatus(a){return a.status==='created'?(a.thumbnail_url?'Ready':'Awaiting preview'):a.status==='short'?'Too short':'Needs review'}
function card(a){
 const article=el('article','asset');article.dataset.assetKey=a.asset_key;
 const body=el('div','body'),meta=el('div','meta');
 meta.append(el('span',a.brand==='E-FWD'?'brand-tag efwd':'brand-tag',a.brand),el('span',null,storageLabel(a)+' · '+assetStatus(a)));
 const name=el('h2',null,a.display_name||a.filename);
 const info=el('div','meta');info.append(el('span',null,'Added: '+dateLabel(a.effective_date_added)),el('span',null,bytes(a.size_bytes)));
 body.append(meta,name,tagList(a),info,details(a),assetControls(a),assetActions(a));article.append(assetPreview(a),body);return article;
}
function listTable(rows){
 const wrap=el('div','table-scroll'),table=el('table','asset-table'),head=el('thead'),hr=el('tr'),body=el('tbody');
 table.setAttribute('aria-label','Footage list');
 wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','Scrollable footage table');
 for(const title of ['Footage','Associations','Date added','Duration','Size','Actions']){const th=el('th',null,title);th.scope='col';hr.append(th)}head.append(hr);
 for(const a of rows){
  const row=el('tr','asset-row');row.dataset.assetKey=a.asset_key;
  const td=(...children)=>{const t=el('td');t.append(...children);return t};
  const identity=el('div','table-identity'),desc=el('div','table-name');desc.append(el('strong',null,a.display_name||a.filename),el('span',a.brand==='E-FWD'?'brand-tag efwd':'brand-tag',a.brand),el('span','subtle',storageLabel(a)+' · '+assetStatus(a)));identity.append(assetPreview(a),desc);
  row.append(td(identity),td(tagList(a)),td(el('span',null,dateLabel(a.effective_date_added))),td(el('span',null,duration(a.duration_seconds))),td(el('span',null,bytes(a.size_bytes))),td(assetActions(a),assetControls(a),details(a)));body.append(row);
 }
 table.append(head,body);wrap.append(table);return wrap;
}
function setLayout(next){layout=next==='list'?'list':'gallery';remember('mam-layout',layout);$('gallery-view').setAttribute('aria-pressed',String(layout==='gallery'));$('list-view').setAttribute('aria-pressed',String(layout==='list'));drawAssets()}
function drawAssets(){const grid=$('grid');grid.classList.toggle('list-mode',layout==='list');grid.replaceChildren(...(visibleAssets.length?(layout==='list'?[listTable(visibleAssets)]:visibleAssets.map(card)):[el('div','empty','No matching assets. Change your filters.')]));selectionChanged()}
$('gallery-view').addEventListener('click',()=>setLayout('gallery'));$('list-view').addEventListener('click',()=>setLayout('list'));
$('gallery-view').setAttribute('aria-pressed',String(layout==='gallery'));$('list-view').setAttribute('aria-pressed',String(layout==='list'));
async function stats(){try{const r=await fetch('/api/stats');if(!r.ok)throw Error();const {results}=await r.json();const count=results.reduce((n,a)=>n+a.count,0),previews=results.reduce((n,a)=>n+(a.previews||0),0);const archive=results.filter(a=>a.source==='archive').reduce((n,a)=>n+a.count,0);const value=fmt.format(count)+' indexed videos · '+fmt.format(count-archive)+' active · '+fmt.format(archive)+' archive · '+fmt.format(previews)+' previews';$('summary').textContent=value;$('home-summary').textContent=value}catch{$('summary').textContent='Catalogue not available';$('home-summary').textContent='Catalogue not available'}}
function filters(){return {q:$('q').value,brand:$('brand').value,source:$('source').value,status:$('status').value,content:$('content').value,hide_aux:$('hide_aux').checked?'1':'0',added_year:$('added_year').value,added_month:$('added_month').value,sort:$('sort').value}}
function selectValue(id,value){const select=$(id);if(value&&id==='added_year'&&(/^\d{4}$/.test(value)||value==='unknown')&&![...select.options].some(o=>o.value===value)){const o=el('option',null,value);o.value=value;select.append(o)}select.value=value;if(select.selectedIndex<0)select.selectedIndex=0}
function setFilters(f){for(const id of ['q','brand','source','status','content','added_year','added_month','sort']){if(id==='q')$(id).value=f[id]||'';else selectValue(id,f[id]||({status:'created',sort:'name'}[id]||''))}$('hide_aux').checked=f.hide_aux==='1';updateMonth()}
function updateMonth(){for(const [year,month] of [['added_year','added_month'],['home-year','home-month']]){const enabled=/^\d{4}$/.test($(year).value);$(month).disabled=!enabled;if(!enabled)$(month).value=''}}
for(let i=1;i<=12;i++){for(const id of ['added_month','home-month']){const o=el('option',null,new Intl.DateTimeFormat('en-GB',{month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2000,i-1,1))));o.value=String(i).padStart(2,'0');$(id).append(o)}}
for(const id of ['added_year','home-year'])$(id).addEventListener('change',updateMonth);
async function addedYears(){
 try{
  const r=await fetch('/api/added-years');if(!r.ok)throw Error();
  const data=await r.json();
  for(const id of ['added_year','home-year']){
   const select=$(id),prior=select.value;select.replaceChildren();
   for(const [v,l] of [['','All years'],...data.years.map(y=>[y,y]),['unknown','Unknown date']]){const o=el('option',null,l);o.value=v;select.append(o)}
   if(prior&&![...select.options].some(o=>o.value===prior)&&/^\d{4}$/.test(prior)){const o=el('option',null,prior);o.value=prior;select.append(o)}
   if([...select.options].some(o=>o.value===prior))select.value=prior;
  }
  updateMonth();const target=$('home-years');target.replaceChildren();
  for(const y of data.counts||data.years.map(year=>({year}))){
   const a=el('a','year-link');a.href='#'+new URLSearchParams({view:'assets',added_year:y.year,status:'all',sort:'added_desc'});
   a.append(el('strong',null,y.year));if(Number.isInteger(y.count))a.append(el('span','subtle',fmt.format(y.count)+' videos'));target.append(a)
  }
  if(data.unknown){const a=el('a','year-link');a.href='#view=assets&status=all&added_year=unknown';a.append(el('strong',null,'Unknown date'),el('span','subtle',fmt.format(data.unknown)+' videos'));target.append(a)}
  if(!target.children.length)target.append(el('p','subtle','No upload dates in the catalogue yet.'));
 }catch{$('home-years').textContent='Available years could not be loaded.'}
}
$('home-search').addEventListener('submit',e=>{e.preventDefault();const p=new URLSearchParams({view:'assets',status:'created'});for(const [id,key] of [['home-q','q'],['home-brand','brand'],['home-source','source'],['home-year','added_year'],['home-month','added_month']])if($(id).value)p.set(key,$(id).value);location.hash=p.toString()});
function routeChanged(){
 clearTimeout(timer);route=readRoute();page=1;selection.clear();
 const p=new URLSearchParams(location.hash.slice(1));
 if(route&&!route.storage)setFilters({q:p.get('q')||'',brand:p.get('brand')||'',source:p.get('source')||'',status:p.get('status')||(route.assets?'created':'all'),content:p.get('content')||'',hide_aux:p.get('hide_aux')||'0',added_year:p.get('added_year')||'',added_month:p.get('added_month')||'',sort:p.get('sort')||'name'});
 load();window.scrollTo(0,0);
}
function persistFilters(){
 if(!route||route.storage)return;
 const p=new URLSearchParams(location.hash.slice(1)),f=filters();
 for(const [k,v] of Object.entries(f)){if(v&&!(k==='hide_aux'&&v==='0')&&!(k==='sort'&&v==='name'))p.set(k,v);else p.delete(k)}
 history.replaceState(null,'','#'+p.toString());
}
async function loadHome(active){
 const target=$('home-projects');target.textContent='Loading projects…';$('home-date-caption').textContent='';
 try{const r=await fetch('/api/home',{signal:active.signal});if(!r.ok)throw Error('Could not load recent projects');const data=await r.json();if(active!==controller)return;target.replaceChildren();
  for(const group of data.projects){const link=el('a','home-project');link.href='#'+new URLSearchParams({collection:'project',name:group.label,status:'created',sort:'added_desc'});
   const thumb=folderPreview(group.thumbnail_url),label=el('h3',null,group.label);link.append(thumb,label,el('span','subtle','Last known upload: '+dateLabel(group.last_added)));target.append(link)}
  if(!data.projects.length)target.append(el('p','subtle','No eligible project footage with known upload dates yet.'));
  else $('home-date-caption').textContent='Based on known original LucidLink upload dates; archive transfer dates are excluded.';
 }catch(e){if(e.name!=='AbortError'&&active===controller){target.textContent='Recent projects could not be loaded. ';const retry=el('button','plain-button','Retry');retry.addEventListener('click',()=>load());target.append(retry)}}
}
const directoryTitles={company:'Companies',project:'Projects & events',person:'People — reviewed',candidate:'People — named video candidates',project_person:'People — unverified project associations'};
function renderNavigation(){
 const crumbs=$('breadcrumbs');crumbs.replaceChildren();crumbs.hidden=!route||route.assets;
 for(const id of ['home','assets','company','project','person','storage'])$('nav-'+id).removeAttribute('aria-current');
 const nav=!route?'home':route?.storage?'storage':route?.directory?(route.directory==='company'?'company':route.directory==='project'?'project':'person'):route?.kind?(route.kind==='company'?'company':route.kind==='project'?'project':['person','candidate','project_person'].includes(route.kind)?'person':'assets'):'assets';
 $('nav-'+nav).setAttribute('aria-current','page');
 $('people-tabs').hidden=!route?.directory||!['person','candidate','project_person'].includes(route.directory);
 for(const a of $('people-tabs').querySelectorAll('a')){const kind=new URLSearchParams(a.hash.slice(1)).get('directory');a.href=linkWithFilters(new URLSearchParams({directory:kind}),filters());if(kind===route?.directory)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')}
 $('home-panel').hidden=Boolean(route);$('browse-panel').hidden=!route;
 $('toolbar').hidden=Boolean(route?.storage);$('clear-filters').hidden=Boolean(route?.storage);
 $('q').placeholder=route?.directory?'Search names…':'Company, person, project, filename…';
 if(!route)return;
 if(route?.storage){$('heading').textContent='Storage & archive';$('intro-text').textContent='Energy allocation: 4.5 TB · all files within /Energy, including WNE.';crumbs.hidden=true;return}
 if(route?.directory){
  $('heading').textContent=directoryTitles[route.directory];$('intro-text').textContent=route.directory==='person'?'People confirmed in reviewed footage.':route.directory==='candidate'||route.directory==='project_person'?'Unverified names; not proof of appearance in individual clips.':'Choose a collection to browse its filming projects and files.';
 }else{
  $('heading').textContent=route.assets?'All footage':(route.folder?route.folder.split('/').at(-1):route.name);
  $('intro-text').textContent=route.assets?'Search active and archived Energy footage, then open the original in LucidLink.':(collectionTypes[route.kind]+' · '+(route.folder?route.name+' · '+route.folder: 'Browse related filming projects and files.'));
 }
 if(!route||route.assets)return;
 function crumb(label,href){const a=el('a',null,label);a.href=href;crumbs.append(a)}
 function sep(){crumbs.append(el('span','crumb-sep','/'))}
 crumb('All footage',linkWithFilters(new URLSearchParams({view:'assets'}),filters()));sep();
 if(route.directory){crumbs.append(el('span','crumb-current',directoryTitles[route.directory]));return}
 if(['company','project','person','candidate','project_person'].includes(route.kind)){crumb(directoryTitles[route.kind],linkWithFilters(new URLSearchParams({directory:route.kind}),filters()));sep()}
 crumb(route.name,collectionHref(route.kind,route.name));
 if(route.folder){
  const parts=route.folder.split('/');
  for(let i=parts[1]==='Energy'?3:2;i<parts.length;i++){
   if(i===3&&parts[i].toLowerCase().replace(/\s/g,'')===route.name.toLowerCase().replace(/\s/g,''))continue;
   sep();const path=parts.slice(0,i+1).join('/');
   if(i===parts.length-1)crumbs.append(el('span','crumb-current',parts[i]));
   else crumb(parts[i],collectionHref(route.kind,route.name,path));
  }
 }
}
function folderPreview(url){
 const thumb=el('div','folder-preview'),fallback=el('span','folder-symbol');fallback.setAttribute('aria-hidden','true');thumb.append(fallback);
 if(url){const img=el('img');img.alt='';img.src=url;img.loading='lazy';img.decoding='async';img.addEventListener('load',()=>fallback.remove());img.addEventListener('error',()=>img.remove());thumb.prepend(img)}
 return thumb;
}
function folderCard(group){
 const a=el('a','folder-card');a.href=route.directory?collectionHref(route.directory,group.label):collectionHref(route.kind,route.name,group.path);
 const thumb=folderPreview(group.thumbnail_url);
 const body=el('div','folder-body'),label=el('h3',null,group.label);
 const info=el('div','folder-meta',(group.brand?group.brand+' · '+storageLabel(group)+' · ':'')+fmt.format(group.count)+' '+(group.count===1?'file':'files'));
 body.append(label,info);if(group.path){const path=el('div','folder-path',group.path);path.title=group.path;body.append(path)}a.append(thumb,body);return a;
}
async function load(){
 controller?.abort();controller=new AbortController();const active=controller,current=route;
 $('notice').textContent='Loading…';renderNavigation();
 $('count').textContent='';$('view-controls').hidden=true;
 $('storage-panel').hidden=true;$('folder-section').hidden=true;$('folders').replaceChildren();$('files-heading').hidden=true;$('grid').replaceChildren();$('pagination').hidden=true;$('bulkbar').hidden=true;visibleAssets=[];
 try{
  if(!current){await loadHome(active);return}
  if(current?.storage){
   const r=await fetch('/api/storage',{signal:active.signal});if(!r.ok)throw Error('Could not load storage data');
   const data=await r.json();if(active!==controller)return;renderStorage(data);$('notice').textContent='';return;
  }
  const params=new URLSearchParams({...filters(),page});
  if(current?.directory){
   params.set('kind',current.directory);const r=await fetch('/api/directory?'+params,{signal:active.signal});if(!r.ok)throw Error('Could not load directory');const data=await r.json();if(active!==controller)return;
   const max=Math.max(1,Math.ceil(data.total/data.limit));if(page>max){page=max;return load()}
   $('folder-section').hidden=false;$('folders').hidden=false;$('folder-heading').textContent=directoryTitles[current.directory];$('view-toggle').hidden=true;
   $('folders').replaceChildren(...data.items.map(folderCard));$('count').textContent=fmt.format(data.total)+' collections';
   if(!data.total)$('grid').replaceChildren(el('div','empty','No matching names. Reviewed people will appear here after metadata is confirmed.'));
   $('page').textContent='Page '+page+' of '+max;$('prev').disabled=page<=1;$('next').disabled=page>=max;$('pagination').hidden=max<=1;$('notice').textContent='';return;
  }
  $('view-toggle').hidden=false;
  if(current.kind){params.set('collection',current.kind);params.set('name',current.name);if(current.folder)params.set('folder',current.folder)}
  let total=null;let direct=true;
  if(current.kind&&!current.all){
   const r=await fetch('/api/collections?'+params,{signal:active.signal});
   if(!r.ok)throw Error('Could not load collection');
   const c=await r.json();if(active!==controller)return;
   total=c.total;
   $('folder-section').hidden=false;$('folder-heading').textContent=current.folder?'Subfolders':'Project folders';
   $('view-toggle').textContent='View all '+fmt.format(c.total)+' files';
   $('view-toggle').href=collectionHref(current.kind,current.name,current.folder,true);
   $('folders').replaceChildren(...c.groups.map(folderCard));
   if(!c.groups.length){$('folder-heading').textContent='Files';$('folders').hidden=true}
   else $('folders').hidden=false;
   $('count').textContent=fmt.format(c.total)+' '+(c.total===1?'file':'files')+(c.groups.length?' · '+fmt.format(c.groups.length)+' '+(c.groups.length===1?'folder':'folders'):'');
   direct=c.direct_count>0;
   if(direct){params.set('folder',c.effective_folder);params.set('direct','1');$('files-heading').hidden=!c.groups.length}
   if(!direct){
    if(!c.total)$('grid').replaceChildren(el('div','empty','No matching files in this collection. Try changing the filters.'));
    $('notice').textContent='';return;
   }
  }else if(current.kind){
   $('folder-section').hidden=false;$('folders').hidden=true;$('folder-heading').textContent='All files';
   $('view-toggle').textContent='Browse folders';
   $('view-toggle').href=collectionHref(current.kind,current.name,current.folder);
  }
  const r=await fetch('/api/assets?'+params,{signal:active.signal});if(!r.ok)throw Error('Could not load catalogue');const data=await r.json();if(active!==controller)return;
  const max=Math.max(1,Math.ceil(data.total/data.limit));if(page>max){page=max;return load()}
  visibleAssets=data.items;$('bulkbar').hidden=!data.items.length;
  $('view-controls').hidden=false;drawAssets();
  if(total===null)$('count').textContent=fmt.format(data.total)+' matching assets';
  else if($('files-heading').hidden===false)$('files-heading').textContent='Files in this folder ('+fmt.format(data.total)+')';
  $('page').textContent='Page '+page+' of '+max;$('prev').disabled=page<=1;$('next').disabled=page>=max;$('pagination').hidden=max<=1;$('notice').textContent='';selectionChanged();
 }catch(e){if(e.name!=='AbortError'&&active===controller){$('notice').textContent=e.message;$('grid').replaceChildren(el('div','empty','Check the database configuration and try again.'))}}
}
$('q').addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{page=1;selection.clear();persistFilters();load()},300)});
for(const id of ['brand','source','status','content','hide_aux','added_year','added_month','sort'])$(id).addEventListener('change',()=>{clearTimeout(timer);page=1;selection.clear();persistFilters();load()});
$('clear-filters').addEventListener('click',()=>{setFilters({status:route?.assets?'created':'all'});persistFilters();page=1;selection.clear();load()});
$('prev').addEventListener('click',()=>{page--;load()});$('next').addEventListener('click',()=>{page++;load()});
window.addEventListener('hashchange',routeChanged);
const editableFields=[
 ['display_name','Display name'],['companies','Companies (semicolon-separated)'],['people_filmed','Confirmed people filmed (semicolon-separated)'],
 ['project','Project / event'],['series','Series'],['content_type','Content type'],['location','Location'],
 ['videographer','Videographer'],['production_stage','Production stage'],['recording_date','Recording date (YYYY-MM-DD)'],
 ['keywords','Keywords (semicolon-separated)'],['candidate_people','Named video candidates (unverified)'],['project_people','Project people (unverified)']
];
function selectionChanged(){
 $('selection-count').textContent=fmt.format(selection.size)+' selected';$('bulk-edit').disabled=!selection.size;
 const n=visibleAssets.filter(a=>selection.has(a.asset_key)).length;
 $('select-visible').checked=visibleAssets.length>0&&n===visibleAssets.length;$('select-visible').indeterminate=n>0&&n<visibleAssets.length;
 for(const x of $('grid').querySelectorAll('[data-asset-key]')){const c=x.querySelector('.asset-select');if(c)c.checked=selection.has(x.dataset.assetKey)}
}
const removableFields=[
 ['companies','Company',true],['people_filmed','Confirmed person',true],['candidate_people','Unverified person',true],
 ['project_people','Project person',true],['project','Project / event',false],['series','Series',false],
 ['content_type','Content type',false],['location','Location',false],['production_stage','Production stage',false],['keywords','Keyword',true]
];
function renderRemovalOptions(rows){
 const target=$('tag-removals');target.replaceChildren();
 for(const [field,label,multi] of removableFields){
  const tags=new Map();
  for(const row of rows){
   const values=multi?splitTags(row[field]):[row[field]].filter(Boolean);
   const found=new Set();
   for(const value of values){
    const key=value.trim().toLowerCase();if(!key||found.has(key))continue;found.add(key);
    if(!tags.has(key))tags.set(key,{value:value.trim(),count:0});
    tags.get(key).count++;
   }
  }
  for(const {value,count} of [...tags.values()].sort((a,b)=>a.value.localeCompare(b.value))){
   const opt=el('label','remove-tag-option'),check=el('input'),body=el('span','remove-tag-text');
   check.type='checkbox';check.dataset.removeField=field;check.dataset.removeValue=value;
   body.append(el('strong',null,value),el('small',null,label+' · '+fmt.format(count)+' of '+fmt.format(rows.length)));
   opt.append(check,body);target.append(opt);
  }
 }
 $('tag-removal-section').hidden=!target.childElementCount;
}
function openEditor(rows){
 if(!rows.length||saving)return;
 editing=rows;$('editor-title').textContent=rows.length===1?'Edit metadata':'Edit '+fmt.format(rows.length)+' files';
 $('editor-description').textContent=rows.length===1?rows[0].filename:'Remove selected tags or tick fields you intend to modify. Other labels and file data stay unchanged.';
 renderRemovalOptions(rows);
 $('editor-fields').replaceChildren();$('editor-status').textContent='';$('editor-token').value='';$('append-tags').checked=rows.length>1;$('confirm-people').checked=false;
 for(const [key,label] of editableFields){
  const wrapper=el('div','editor-field'),head=el('label','editor-check'),apply=el('input');
  apply.type='checkbox';apply.dataset.field=key;head.append(apply,document.createTextNode(' '+label));
  const val=el('input');val.type='text';val.dataset.value=key;val.maxLength=key==='display_name'||key==='keywords'?1024:key==='recording_date'?10:512;
  val.value=rows.length===1?(rows[0][key]??(key==='display_name'?rows[0].filename:'')):'';val.placeholder=rows.length>1?'Leave unchanged unless checked':'';
  val.addEventListener('input',()=>apply.checked=true);wrapper.append(head,val);$('editor-fields').append(wrapper);
 }
 $('editor').showModal();
}
async function saveEditor(){
 if(saving)return;
 const changes={};for(const c of $('editor-fields').querySelectorAll('input[data-field]'))if(c.checked)changes[c.dataset.field]=$('editor-fields').querySelector('input[data-value="'+c.dataset.field+'"]').value;
 const remove_tags={};
 for(const c of $('tag-removals').querySelectorAll('input[data-remove-field]:checked')){
  const k=c.dataset.removeField;(remove_tags[k]??=[]).push(c.dataset.removeValue);
 }
 if(!Object.keys(changes).length&&!Object.keys(remove_tags).length){$('editor-status').textContent='Choose fields to edit or tags to remove.';return}
 if(changes.people_filmed&&!$('confirm-people').checked){$('editor-status').textContent='Confirm that the people appear in every selected clip.';return}
 if(!changes.display_name&&Object.hasOwn(changes,'display_name')){$('editor-status').textContent='Display name cannot be empty.';return}
 const token=$('editor-token').value;if(!token){$('editor-status').textContent='Enter your existing import token.';return}
 const append=$('append-tags').checked?Object.keys(changes).filter(k=>['companies','people_filmed','candidate_people','project_people','keywords'].includes(k)):[];
 const confirmed=$('confirm-people').checked;
 saving=true;$('save-editor').disabled=true;$('close-editor').disabled=true;$('editor-token').value='';
 let applied=0,skipped=0;
 try{
  for(let i=0;i<editing.length;i+=20){
   const batch=editing.slice(i,i+20).map(a=>({asset_key:a.asset_key,source_path:a.path,expected_evidence:a.evidence??null,changes,remove_tags,append_fields:append,confirm_people:confirmed}));
   const r=await fetch('/api/edit-metadata',{method:'POST',headers:{'Authorization':'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(batch)});
   const result=await r.json();if(!r.ok)throw Error(result.error||'Save failed');
   applied+=result.applied;skipped+=result.skipped;
   $('editor-status').textContent=fmt.format(applied)+' saved, '+fmt.format(skipped)+' skipped.';
  }
  $('editor').close();selection.clear();await addedYears();await load();$('notice').textContent=fmt.format(applied)+' updated'+(skipped?' · '+fmt.format(skipped)+' unchanged or skipped; reload and review':'');
 }catch(e){$('editor-status').textContent=e.message+' ('+applied+' saved before error). Close and reload to review before retrying.'}
 finally{saving=false;$('save-editor').disabled=false;$('close-editor').disabled=false}
}
$('select-visible').addEventListener('change',()=>{for(const a of visibleAssets){if($('select-visible').checked)selection.set(a.asset_key,a);else selection.delete(a.asset_key)}selectionChanged()});
$('clear-selection').addEventListener('click',()=>{selection.clear();selectionChanged()});
$('bulk-edit').addEventListener('click',()=>openEditor([...selection.values()]));
$('close-editor').addEventListener('click',()=>{if(!saving){$('editor-token').value='';$('editor').close();if($('editor-status').textContent.includes('before error')){selection.clear();load()}}});
$('save-editor').addEventListener('click',saveEditor);
$('editor').addEventListener('cancel',e=>{if(saving)e.preventDefault();else $('editor-token').value=''});
const lifecycles={unclassified:'Unclassified',active:'Active production',awaiting_approval:'Awaiting approval',completed:'Completed',keep_active:'Keep active',archive_approved:'Archive approved (manual)',archived:'Archived (manual)',cold:'Cold storage (manual)'};
const decisions={unclassified_scope:'Storage only',needs_classification:'Needs classification',keep_active:'Keep active',manual_status:'Recorded status',needs_scan:'Needs fresh scan',recent:'Recent / incomplete dates',needs_history:'Needs verified history',candidate:'Archive candidate',priority:'Priority candidate'};
function storageSize(n){return n>=1e12?(n/1e12).toFixed(2)+' TB':n>=1e9?(n/1e9).toFixed(1)+' GB':bytes(n)}
function metric(label,value,sub){const box=el('div','storage-metric');box.append(el('span',null,label),el('strong',null,value));if(sub)box.append(el('small',null,sub));return box}
function renderStorage(data){
 const panel=$('storage-panel');panel.hidden=false;panel.replaceChildren();
 const s=data.snapshot,hero=el('div','storage-hero'),metrics=el('div','storage-metrics');
 metrics.append(metric('Energy allocation','4.50 TB','Operational target 3.60 TB'),metric('Active indexed videos',storageSize(data.indexed.bytes),fmt.format(data.indexed.files)+' videos · recorded sizes only'),metric('Archive indexed videos',storageSize(data.archive_indexed?.bytes||0),fmt.format(data.archive_indexed?.files||0)+' videos · not total archive usage or active allocation'));
 const arch=data.archive_snapshot;
 metrics.append(metric('Measured archive usage',arch?storageSize(arch.bytes):'Not scanned',arch?(arch.complete&&!arch.stale?'':'Incomplete or stale · ')+fmt.format(arch.files)+' files · Energy Voice / EFWD only':'Run archive storage inventory separately'));
 if(!s){
  metrics.append(metric('Measured Energy usage','Not scanned','Full Energy folder inventory required'));
  hero.append(metrics,el('p','storage-warning','Run scripts/scan_storage.py on the mounted Energy folder and upload its aggregate snapshot. Until then total usage and archive eligibility are unknown.'));
  panel.append(hero);$('count').textContent='No storage snapshot';return;
 }
 const percent=100*s.total_bytes/data.allocation,reliable=s.complete&&!s.stale;
 const level=percent>=100?'Allocation reached':percent>=95?'Critical':percent>=90?'Action required':percent>=80?'Review':percent>=70?'Monitor':'Healthy';
 const value=storageSize(s.total_bytes);
 metrics.append(metric('Measured logical usage',value,(s.complete?'':'Partial estimate · ')+percent.toFixed(1)+'% of allocation'),metric('Remaining to allocation',s.complete?storageSize(Math.max(0,data.allocation-s.total_bytes)):'Unknown',reliable?level:'Check snapshot coverage and freshness'));
 const bar=el('progress','storage-progress');bar.max=data.allocation;bar.value=Math.min(s.total_bytes,data.allocation);
 hero.append(metrics,bar,el('p','storage-caption','Snapshot: '+new Date(s.finished_at).toLocaleString('en-GB')+' · '+fmt.format(s.file_count)+' regular files. Logical file sizes, not billing or quota reports.'));
 if(!reliable)hero.append(el('p','storage-warning','Snapshot incomplete or older than 48 hours. Errors: '+s.errors+'; skipped links: '+s.skipped_links+'; special files: '+s.skipped_special+'. Archive eligibility suspended.'));
 if(reliable&&percent>=80)hero.append(el('p','storage-warning','Operational target reached. Folders eligible for review are listed below; no files are moved automatically.'));
 panel.append(hero);
 if(arch){const section=el('div','storage-top');section.append(el('h2',null,'Archive folder breakdown'),el('p','storage-caption','Archive snapshot: '+new Date(arch.finished_at).toLocaleString('en-GB')+' · separate from active allocation.'));for(const g of arch.groups){const line=el('div','storage-row');line.append(el('span',null,g.path),el('strong',null,storageSize(g.bytes)));section.append(line)}panel.append(section)}
 const tops=new Map();for(const g of s.groups){const k=g.path.split('/')[2]||'(Energy root)';tops.set(k,(tops.get(k)||0)+g.bytes)}
 const top=el('div','storage-top');top.append(el('h2',null,'Energy folder breakdown'));
 for(const [name,val] of [...tops].sort((a,b)=>b[1]-a[1])){const row=el('div','storage-row');row.append(el('span',null,name),el('strong',null,storageSize(val)));top.append(row)}
 panel.append(top);
 const candidates=s.groups.filter(g=>['candidate','priority'].includes(g.decision.status));
 const review=el('div','storage-top');review.append(el('h2',null,'Project archive review'),el('p','storage-caption',fmt.format(candidates.length)+' candidates · '+storageSize(candidates.reduce((n,g)=>n+g.bytes,0))+' potential recovery. No automatic archive or deletion. Store-only groups are not eligible.'));
 const tools=el('div','storage-filters'),input=el('input'),select=el('select'),table=el('div','storage-projects');
 input.type='search';input.placeholder='Filter folders…';input.setAttribute('aria-label','Filter folders');
 for(const [v,l] of [['all','All groups'],['candidates','Archive candidates'],['reviewable','Reviewable projects'],['needs_history','Needs history'],['unclassified','Other / unclassified']]){const o=el('option',null,l);o.value=v;select.append(o)}
 select.setAttribute('aria-label','Filter archive status');
 function draw(){
  table.replaceChildren();const q=input.value.trim().toLowerCase(),f=select.value;
  const groups=s.groups.filter(g=>g.path.toLowerCase().includes(q)&&(f==='all'||f==='candidates'&&['candidate','priority'].includes(g.decision.status)||f==='reviewable'&&g.reviewable||f==='needs_history'&&g.decision.status==='needs_history'||f==='unclassified'&&(!g.reviewable||g.decision.status==='needs_classification'))).sort((a,b)=>b.bytes-a.bytes);
  for(const g of groups){
   const row=el('div','storage-project'),text=el('div','storage-project-main'),meta=el('div','storage-project-meta');
   text.append(el('strong',null,g.path),el('small',null,fmt.format(g.files)+' files · modified '+g.latest_modified.slice(0,10)));
   meta.append(el('strong',null,storageSize(g.bytes)),el('span','storage-status',decisions[g.decision.status]||g.decision.status));
   row.append(text,meta,el('small','storage-reason',g.decision.reason));
   if(g.reviewable){const b=el('button','edit-link',lifecycles[g.review?.lifecycle||'unclassified']+' · Edit');b.type='button';b.addEventListener('click',()=>openArchiveReview(g));row.append(b)}
   table.append(row);
  }
  if(!groups.length)table.append(el('p','storage-caption','No matching groups.'));
 }
 input.addEventListener('input',draw);select.addEventListener('change',draw);tools.append(input,select);review.append(tools,table);panel.append(review);draw();$('count').textContent='Storage snapshot';
}
let recordState=null,recordSaving=false;
function openRecord(title,description,endpoint,identity,fields){
 $('record-title').textContent=title;$('record-description').textContent=description;$('record-token').value='';$('record-status').textContent='';$('record-fields').replaceChildren();
 recordState={endpoint,identity,fields};
 for(const field of fields){
  const label=el('label','editor-field'),name=el('span',null,field.label);let input;
  if(field.options){input=el('select');for(const [v,l] of Object.entries(field.options)){const o=el('option',null,l);o.value=v;input.append(o)}}
  else if(field.type==='textarea'){input=el('textarea');input.maxLength=1000}
  else{input=el('input');input.type=field.type||'text';if(!field.type)input.maxLength=512}
  input.dataset.key=field.key;if(field.type==='checkbox')input.checked=Boolean(field.value);else input.value=field.value??'';
  label.append(name,input);$('record-fields').append(label);
 }
 $('record-dialog').showModal();
}
function openProvenance(a){
 openRecord('Production information','Enter only confirmed attribution and dates. Folder and filename suggestions remain separate. Neither creation time nor uploader is inferred from filesystem timestamps.','/api/edit-provenance',{asset_key:a.asset_key,source_path:a.path,expected_revision:a.provenance_revision??null},[
 {key:'filmed_by',label:'Filmed by (confirmed)',value:a.filmed_by},{key:'date_filmed',label:'Date filmed',type:'date',value:a.date_filmed},
 {key:'uploaded_by',label:'Uploaded by (confirmed)',value:a.uploaded_by},{key:'date_added',label:'Original date added to LucidLink (confirmed)',type:'date',value:a.date_added}]);
}
function openArchiveReview(g){
 const r=g.review||{};
 openRecord('Archive review',g.path+' · lifecycle and dates are manually recorded. Enter confirmed audit history only; blank means unknown. Approval does not transfer any media.','/api/edit-archive-review',{project_path:g.path,expected_revision:r.revision??null},[
 {key:'lifecycle',label:'Project lifecycle',options:lifecycles,value:r.lifecycle||'unclassified'},
 {key:'completed_on',label:'Completion date',type:'date',value:r.completed_on},{key:'last_added',label:'Last confirmed upload',type:'date',value:r.last_added},
 {key:'last_access',label:'Last confirmed meaningful access',type:'date',value:r.last_access},{key:'coverage_since',label:'Verified audit coverage since',type:'date',value:r.coverage_since},
 {key:'no_access_confirmed',label:'Verified no meaningful access during coverage',type:'checkbox',value:r.no_access_confirmed},
 {key:'note',label:'Evidence / review note (no personal activity detail)',type:'textarea',value:r.note}]);
}
async function saveRecord(){
 if(recordSaving||!recordState)return;const token=$('record-token').value;if(!token){$('record-status').textContent='Enter import token.';return}
 const payload={...recordState.identity};
 for(const input of $('record-fields').querySelectorAll('[data-key]'))payload[input.dataset.key]=input.type==='checkbox'?(input.checked?1:0):input.value;
 recordSaving=true;$('record-save').disabled=true;$('record-close').disabled=true;$('record-token').value='';
 try{const r=await fetch(recordState.endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await r.json();if(!r.ok)throw Error(result.error||'Save failed');$('record-dialog').close();selection.clear();await addedYears();await load();$('notice').textContent='Saved';}
 catch(e){$('record-status').textContent=e.message}
 finally{recordSaving=false;$('record-save').disabled=false;$('record-close').disabled=false}
}
$('record-save').addEventListener('click',saveRecord);$('record-close').addEventListener('click',()=>{if(!recordSaving){$('record-token').value='';$('record-dialog').close()}});
$('record-dialog').addEventListener('cancel',e=>{if(recordSaving)e.preventDefault();else $('record-token').value=''});
stats();addedYears();routeChanged();
