const $=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat('en-GB');
let page=1, controller, timer;
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=text;return node}
function duration(n){if(n==null)return '–';const sec=Math.floor(n);return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')}
function bytes(n){if(n==null)return 'Unknown size';return n>=1e9?(n/1e9).toFixed(1)+' GB':(n/1e6).toFixed(1)+' MB'}
async function copy(value){try{await navigator.clipboard.writeText(value);$('notice').textContent='LucidLink link copied.'}catch{$('notice').textContent='Copy unavailable; use Open file.'}}
function card(a){
 const article=el('article','asset'),thumb=el('div','thumb'),placeholder=el('span','placeholder','No preview available');
 thumb.append(placeholder);
 if(a.thumbnail_url){const img=el('img');img.alt='Preview of '+a.filename;img.loading='lazy';img.decoding='async';img.src=a.thumbnail_url;img.addEventListener('load',()=>placeholder.remove());img.addEventListener('error',()=>img.remove());thumb.prepend(img)}
 if(a.duration_seconds!=null)thumb.append(el('span','duration',duration(a.duration_seconds)));
 const body=el('div','body'),meta=el('div','meta');meta.append(el('span','tag',a.brand),el('span',null,a.file_id));
 const name=el('h2',null,a.filename),path=el('div','path',a.path);path.title=a.path;
 const info=el('div','meta');info.append(el('span',null,bytes(a.size_bytes)),el('span',null,a.status==='created'?(a.thumbnail_url?'Ready':'Awaiting preview'):a.status==='short'?'Too short':'Needs review'));
 const actions=el('div','actions'),open=el('a',null,'Open file'),folder=el('a','folder-link','Open folder'),cp=el('button',null,'Copy link');
 open.href=a.direct_link;
 const folderUrl=new URL(a.direct_link);
 folderUrl.searchParams.set('reveal','true');
 folder.href=folderUrl.toString();
 cp.addEventListener('click',()=>copy(a.direct_link));actions.append(open,folder,cp);
 body.append(meta,name,path,info,actions);article.append(thumb,body);return article;
}
async function stats(){try{const r=await fetch('/api/stats');if(!r.ok)throw Error();const {results}=await r.json();const count=results.reduce((n,a)=>n+a.count,0),previews=results.reduce((n,a)=>n+(a.previews||0),0);$('summary').textContent=fmt.format(count)+' indexed videos · '+fmt.format(previews)+' previews available'}catch{$('summary').textContent='Catalogue not available'}}
async function load(){controller?.abort();controller=new AbortController();const active=controller;$('notice').textContent='Loading…';
 try{const params=new URLSearchParams({q:$('q').value,brand:$('brand').value,status:$('status').value,page});const r=await fetch('/api/assets?'+params,{signal:active.signal});if(!r.ok)throw Error('Could not load catalogue');const data=await r.json();if(active!==controller)return;
 const max=Math.max(1,Math.ceil(data.total/data.limit));if(page>max){page=max;return load()}
 $('grid').replaceChildren(...(data.items.length?data.items.map(card):[el('div','empty','No matching assets. Import your manifest or change your filters.')]));
 $('count').textContent=fmt.format(data.total)+' matching assets';$('page').textContent='Page '+page+' of '+max;$('prev').disabled=page<=1;$('next').disabled=page>=max;$('notice').textContent='';
 }catch(e){if(e.name!=='AbortError'){$('notice').textContent=e.message;$('grid').replaceChildren(el('div','empty','Check the database configuration and try again.'))}}
}
$('q').addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{page=1;load()},300)});
for(const id of ['brand','status'])$(id).addEventListener('change',()=>{page=1;load()});
$('prev').addEventListener('click',()=>{page--;load()});$('next').addEventListener('click',()=>{page++;load()});
stats();load();
