#!/usr/bin/env python3
"""Read-only stat inventory of the mounted Energy directory. No media content read."""
import argparse, datetime as dt, json, os, stat, sys, getpass
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit
from import_manifest import send
GENERIC={"daily edit","conferences","reporter videos","evol","evol live","evol  riverside","in focus","efwd events","mega moment","editorial interviews","fwd thinking","breaking news","studio records","stock images of ev team"}
def now():return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
def project(parts):
    # Brand root / generic collection roots; other Energy areas are counted but
    # not offered as archive projects without explicit scope classification.
    if not parts:return "/Energy"
    if parts[0] not in {"Energy Voice","EFWD","WNE"}:return "/Energy/"+parts[0]
    if len(parts)==1:return "/Energy/"+parts[0]
    n=3 if parts[1].lower() in GENERIC else 2
    return "/Energy/"+"/".join(parts[:min(n,len(parts))])
def scan(root):
    if root.name!="Energy" or root.is_symlink() or not root.is_dir():raise ValueError("Select the actual mounted Energy folder, not the filespace root or a symlink")
    start=now();groups=defaultdict(lambda:{"bytes":0,"files":0,"latest_modified":None,"mp4_mov_bytes":0,"mp4_mov_files":0})
    errors=0;links=0;special=0;examples=[]
    def error(path,exc):
        nonlocal errors
        errors+=1
        if len(examples)<10:examples.append(str(path)+": "+str(exc))
    stack=[(root,())]
    while stack:
        folder,parts=stack.pop()
        try:
            with os.scandir(folder) as entries:
                for ent in entries:
                    try:
                        if ent.is_symlink():links+=1;continue
                        s=ent.stat(follow_symlinks=False)
                        if stat.S_ISDIR(s.st_mode):stack.append((Path(ent.path),parts+(ent.name,)));continue
                        if not stat.S_ISREG(s.st_mode):special+=1;continue
                        g=groups[project(parts)];g["bytes"]+=s.st_size;g["files"]+=1
                        if Path(ent.name).suffix.lower() in (".mov",".mp4"):g["mp4_mov_bytes"]+=s.st_size;g["mp4_mov_files"]+=1
                        m=dt.datetime.fromtimestamp(s.st_mtime,dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
                        if not g["latest_modified"] or m>g["latest_modified"]:g["latest_modified"]=m
                    except (OSError,ValueError,OverflowError) as exc:error(ent.path,exc)
        except OSError as exc:error(folder,exc)
    result={"scope":"/Energy","started_at":start,"finished_at":now(),"errors":errors,"skipped_links":links,"skipped_special":special,
     "groups":[dict(path=k,**v) for k,v in sorted(groups.items())]}
    result["total_bytes"]=sum(g["bytes"] for g in result["groups"]);result["file_count"]=sum(g["files"] for g in result["groups"])
    for msg in examples:print("Scan warning:",msg,file=sys.stderr)
    return result
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("folder",type=Path);p.add_argument("--output",type=Path,default=Path("energy-storage-snapshot.json"));p.add_argument("--url");p.add_argument("--upload",action="store_true");a=p.parse_args()
    if a.upload:
        u=urlsplit(a.url or "")
        if u.scheme!="https" or not u.hostname or u.username or u.password or u.path not in ("","/") or u.query or u.fragment:p.error("Use exact HTTPS Worker origin with --url")
    root=a.folder.expanduser().absolute();print("Scanning regular-file logical sizes (no media read):",root,flush=True)
    r=scan(root);a.output.expanduser().write_text(json.dumps(r,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(f"{r['file_count']:,} files; {r['total_bytes']/1e12:.3f} TB logical; {r['errors']} errors; {r['skipped_links']} symlinks; {r['skipped_special']} special files")
    print("Snapshot:",a.output)
    if not a.upload:return
    print("Upload target:",a.url,"; project paths and aggregate size/timestamps only.")
    if input("Type YES to upload: ")!="YES":raise SystemExit("Cancelled")
    token=os.environ.get("MAM_IMPORT_TOKEN") or getpass.getpass("Import token (hidden): ")
    if not token:raise SystemExit("Missing token")
    data=json.dumps(r,ensure_ascii=False).encode()
    if len(data)>500000:raise ValueError("Snapshot too large; review grouping")
    print(send(a.url.rstrip("/"),token,"/api/import-storage","POST",data,{"Content-Type":"application/json"}))
if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError) as e:sys.exit(str(e))
