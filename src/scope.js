export const ARCHIVE='archivelucid.dc-thomson';
export const ACTIVE='av.dc-thomson';
const ACTIVE_HOSTS=new Set([ACTIVE,'demo.invalid','demo.example']);
export function scopeRoots(host){
 return host===ARCHIVE?[['/Energy Voice','Energy Voice'],['/EFWD','E-FWD']]:ACTIVE_HOSTS.has(host)?[['/Energy/Energy Voice','Energy Voice'],['/Energy/EFWD','E-FWD']]:[];
}
export function safeScopedPath(path,host,allowRoot=false){
 if(typeof path!=='string'||path.length>4096||/[\x00\r\n]/.test(path)||path.includes('//')||path.endsWith('/')||path.split('/').some(x=>x==='.'||x==='..'))return false;
 return scopeRoots(host).some(([root])=>path.startsWith(root+'/')||allowRoot&&path===root);
}
export function brandFor(path,host){return safeScopedPath(path,host)?scopeRoots(host).find(([root])=>path.startsWith(root+'/'))?.[1]:null}
export function folderValid(path){return [ACTIVE,ARCHIVE].some(host=>safeScopedPath(path,host,true))}
