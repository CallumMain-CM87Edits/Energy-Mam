#!/usr/bin/env python3
"""Read completed Classic audit logs locally; upload only scoped video creation dates."""
import argparse, collections, getpass, json, os, re, sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from import_manifest import send

ROOTS=("/Energy/Energy Voice/","/Energy/EFWD/")
ID=re.compile(r"\d{1,20}:\d{1,20}")
HOST=re.compile(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,127}")

def collect(paths, filespace):
    files=set()
    for path in paths:
        p=path.expanduser()
        if p.is_symlink(): raise ValueError("Do not use symlinked audit sources")
        if p.is_dir():
            files.update(x for x in p.rglob("*.log") if x.is_file() and not x.is_symlink())
        elif p.is_file() and p.name.endswith(".log"): files.add(p)
        else: raise ValueError("Use completed .log files or their parent directory")
    if not files: raise ValueError("No completed .log files found")
    rows={};counts=collections.Counter(); schemas=set()
    for p in sorted(files):
        with p.open(encoding="utf-8-sig") as f:
            for n,line in enumerate(f,1):
                if not line.strip():continue
                try:
                    d=json.loads(line)
                    if d["schemaVersion"]!="1.0":raise ValueError("Unsupported schema")
                    event=d["event"];op=d["operation"]
                    action=op["action"];ts=d["timestamp"];path=op["entryPath"];fid=op["fileId"]
                    if not isinstance(action,str) or type(ts)!=int or not isinstance(path,str) or not isinstance(fid,str):raise ValueError("Invalid field types")
                    if not 946684800000000<=ts<=int(datetime.now(timezone.utc).timestamp()*1e6)+86400000000:raise ValueError("Unexpected timestamp unit/range")
                    if event["filespace"]!=filespace:counts["other_filespace"]+=1;continue
                    schemas.add(str(event["filespaceUuid"]))
                except (ValueError,KeyError,TypeError) as e:
                    raise ValueError(f"Invalid audit record at {p.name}:{n} ({type(e).__name__}); no upload performed") from None
                counts["events"]+=1;counts[action]+=1
                if action!="FileCreate" or not path.startswith(ROOTS) or not path.lower().endswith((".mp4",".mov")):continue
                if not ID.fullmatch(fid) or len(path)>4096 or any(x in path for x in ("//","\x00","\r","\n")) or any(x in (".","..") for x in path.split("/")):raise ValueError("Invalid scoped media identity/path")
                counts["video_creates"]+=1
                key=filespace+"/"+fid
                if key not in rows or ts<rows[key]["created_us"]:
                    rows[key]={"asset_key":key,"source_path":path,"created_us":ts}
    if len(schemas)>1:raise ValueError("Multiple filespace UUIDs for the selected name; stop and verify identity")
    return sorted(rows.values(),key=lambda r:r["asset_key"]),counts,len(files)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("logs",type=Path,nargs="+")
    p.add_argument("--filespace",default="av.dc-thomson")
    p.add_argument("--url")
    p.add_argument("--upload",action="store_true",help="Without this flag performs a local dry run only")
    a=p.parse_args()
    if not HOST.fullmatch(a.filespace):p.error("Invalid filespace name")
    rows,counts,files=collect(a.logs,a.filespace)
    print(f"{files:,} completed logs; {counts['events']:,} events in selected filespace; {counts['video_creates']:,} scoped video creation events; {len(rows):,} unique dates.")
    print("No raw logs, user names, hostnames, read events or file contents are uploaded.")
    if not a.upload or not rows:return
    u=urlsplit(a.url or "")
    if u.scheme!="https" or not u.hostname or u.username or u.password or u.path not in ("","/") or u.query or u.fragment:p.error("Use exact HTTPS Worker origin with --url")
    print("Destination:",a.url)
    if input("Upload dates for matches in the existing catalogue? Type YES: ")!="YES":raise SystemExit("Cancelled")
    token=os.environ.get("MAM_IMPORT_TOKEN") or getpass.getpass("Import token (hidden): ")
    if not token:raise SystemExit("Missing token")
    applied=skipped=0
    for i in range(0,len(rows),25):
        batch=rows[i:i+25]
        result=send(a.url.rstrip("/"),token,"/api/import-audit-dates","POST",json.dumps(batch,ensure_ascii=False).encode(),{"Content-Type":"application/json"})
        if result.get("accepted")!=len(batch) or "applied" not in result:raise RuntimeError("Unexpected import response")
        applied+=result["applied"];skipped+=result["skipped"]
        print(f"{i+len(batch):,}/{len(rows):,}; {applied:,} applied, {skipped:,} skipped",flush=True)
    print(f"Complete: {applied:,} applied; {skipped:,} skipped (unmatched or same/earlier date already recorded).")

if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError) as e:sys.exit(str(e))
