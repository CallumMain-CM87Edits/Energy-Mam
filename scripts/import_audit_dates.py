#!/usr/bin/env python3
"""Read completed Classic audit logs locally; upload only scoped video creation dates."""
import argparse, collections, getpass, json, os, re, sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from import_manifest import send

from media_scope import roots, ACTIVE, ARCHIVE
ID=re.compile(r"\d{1,20}:\d{1,20}")
HOST=re.compile(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,127}")
SUPPORTED_SCHEMAS={"1.0","1.1","1.2"}

def collect(paths, filespace):
    scope=roots(filespace)
    files=set()
    for path in paths:
        p=path.expanduser()
        if p.is_symlink(): raise ValueError("Do not use symlinked audit sources")
        if p.is_dir():
            files.update(x for x in p.rglob("*.log") if x.is_file() and not x.is_symlink())
        elif p.is_file() and p.name.endswith(".log"): files.add(p)
        else: raise ValueError("Use completed .log files or their parent directory")
    if not files: raise ValueError("No completed .log files found")
    rows={};counts=collections.Counter(); filespace_uuids=set()
    for p in sorted(files):
        with p.open(encoding="utf-8-sig") as f:
            for n,line in enumerate(f,1):
                if not line.strip():continue
                try:
                    d=json.loads(line)
                    if not isinstance(d,dict):raise ValueError("Expected a JSON object")
                    version=d["schemaVersion"]
                    if not isinstance(version,str) or version not in SUPPORTED_SCHEMAS:
                        safe_version=version if isinstance(version,str) and re.fullmatch(r"\d{1,3}\.\d{1,3}",version) else "(invalid type/format)"
                        raise ValueError(f"Unsupported schemaVersion {safe_version}; supported: 1.0, 1.1, 1.2")
                    event=d["event"];op=d["operation"]
                    if not isinstance(event,dict) or not isinstance(op,dict):raise ValueError("Expected event and operation objects")
                    action=op["action"];ts=d["timestamp"];path=op["entryPath"];fid=op["fileId"]
                    if not isinstance(action,str) or type(ts)!=int or not isinstance(path,str) or not isinstance(fid,str):raise ValueError("Invalid field types")
                    if not 946684800000000<=ts<=int(datetime.now(timezone.utc).timestamp()*1e6)+86400000000:raise ValueError("Unexpected timestamp unit/range")
                    if event["filespace"]!=filespace:counts["other_filespace"]+=1;continue
                    uuid=event["filespaceUuid"]
                    if not isinstance(uuid,str) or not uuid.strip():raise ValueError("Invalid filespace UUID")
                    filespace_uuids.add(uuid)
                except json.JSONDecodeError as e:
                    raise ValueError(f"Invalid audit record at {p.name}:{n} (malformed JSON at column {e.colno}); no upload performed") from None
                except KeyError as e:
                    raise ValueError(f"Invalid audit record at {p.name}:{n} (missing required field {e.args[0]}); no upload performed") from None
                except (ValueError,TypeError) as e:
                    reason=str(e) if isinstance(e,ValueError) else "Invalid structure"
                    raise ValueError(f"Invalid audit record at {p.name}:{n} ({reason}); no upload performed") from None
                counts["events"]+=1;counts[action]+=1;counts["schema:"+version]+=1
                if action!="FileCreate" or not path.startswith(scope) or not path.lower().endswith((".mp4",".mov")):continue
                if not ID.fullmatch(fid) or len(path)>4096 or any(x in path for x in ("//","\x00","\r","\n")) or any(x in (".","..") for x in path.split("/")):raise ValueError("Invalid scoped media identity/path")
                counts["video_creates"]+=1
                key=filespace+"/"+fid
                if key not in rows or ts<rows[key]["created_us"]:
                    rows[key]={"asset_key":key,"source_path":path,"created_us":ts}
    if len(filespace_uuids)>1:raise ValueError("Multiple filespace UUIDs for the selected name; stop and verify identity")
    return sorted(rows.values(),key=lambda r:r["asset_key"]),counts,len(files)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("logs",type=Path,nargs="+")
    p.add_argument("--filespace",default=ACTIVE,choices=[ACTIVE,ARCHIVE])
    p.add_argument("--url")
    p.add_argument("--upload",action="store_true",help="Without this flag performs a local dry run only")
    a=p.parse_args()
    if not HOST.fullmatch(a.filespace):p.error("Invalid filespace name")
    rows,counts,files=collect(a.logs,a.filespace)
    print(f"{files:,} completed logs; {counts['events']:,} events in selected filespace; {counts['video_creates']:,} scoped video creation events; {len(rows):,} unique dates.")
    print("Schema versions: "+", ".join(f"{v}: {counts['schema:'+v]:,} events" for v in sorted(SUPPORTED_SCHEMAS) if counts["schema:"+v]))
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
