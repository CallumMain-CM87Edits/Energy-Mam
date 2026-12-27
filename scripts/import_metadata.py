#!/usr/bin/env python3
"""Upload reviewed metadata only. Does not create media records or upload thumbnails."""
import argparse,csv,getpass,json,os,re,sys
from pathlib import Path
from urllib.parse import urlsplit
from import_manifest import send
from media_scope import ROOTS

FIELDS=["asset_key","source_path","display_name","project","series","companies","people_filmed","candidate_people","project_people","videographer","location","content_type","production_stage","recording_date","keywords","review_status","evidence"]
LIMITS={k:512 for k in FIELDS}
LIMITS.update(asset_key=180,source_path=4096,display_name=1024,keywords=1024,evidence=2048,recording_date=10,review_status=20)

def read_rows(path):
    seen=set();rows=[]
    with path.open(encoding="utf-8-sig",newline="") as f:
        reader=csv.DictReader(f)
        if not set(FIELDS)<=set(reader.fieldnames or []):raise ValueError("CSV missing required columns")
        for n,row in enumerate(reader,2):
            r={}
            for k in FIELDS:
                v=row.get(k)
                if v is None:raise ValueError(f"Row {n}: missing {k}")
                # Undo formula protection applied by the generator; never evaluate formulas.
                if len(v)>1 and v[0]=="'" and v[1] in "=+-@\t\r":v=v[1:]
                v=v.strip() if k!="source_path" else v
                if len(v)>LIMITS[k] or any(c in v for c in "\x00\r\n"):raise ValueError(f"Row {n}: invalid {k}")
                r[k]=v
            if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,127}/\d{1,20}:\d{1,20}",r["asset_key"]):raise ValueError(f"Row {n}: invalid asset key")
            if r["asset_key"] in seen:raise ValueError(f"Row {n}: duplicate asset key")
            if not r["source_path"].startswith(ROOTS.get(r["asset_key"].split("/")[0],())) or not r["display_name"]:raise ValueError(f"Row {n}: invalid path or display name")
            if r["review_status"] not in ("automatic","needs_review","verified"):raise ValueError(f"Row {n}: invalid review status")
            if r["people_filmed"] and r["review_status"]!="verified":raise ValueError(f"Row {n}: confirmed people require review_status=verified")
            if r["recording_date"] and not re.fullmatch(r"\d{4}-\d{2}-\d{2}",r["recording_date"]):raise ValueError(f"Row {n}: dates must be YYYY-MM-DD (format column as text)")
            seen.add(r["asset_key"]);rows.append(r)
    return rows
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("csv",type=Path);p.add_argument("--url")
    p.add_argument("--dry-run",action="store_true")
    p.add_argument("--limit",type=int,default=0,help="First N records, useful for testing")
    a=p.parse_args()
    if a.limit<0:p.error("--limit must be non-negative")
    rows=read_rows(a.csv.expanduser())
    if a.limit:rows=rows[:a.limit]
    print(f"{len(rows):,} metadata rows; {sum(bool(r['companies']) for r in rows):,} with company tags; {sum(bool(r['people_filmed']) for r in rows):,} with reviewed people.",flush=True)
    if a.dry_run:return
    if not a.url:p.error("--url required")
    u=urlsplit(a.url)
    if u.scheme!="https" or not u.hostname or u.username or u.password or u.path not in ("","/") or u.query or u.fragment:p.error("Use exact HTTPS Worker origin")
    base=a.url.rstrip("/")
    print("Destination:",base)
    if input("Upload metadata (no images)? Type YES: ")!="YES":raise SystemExit("Cancelled")
    token=os.environ.get("MAM_IMPORT_TOKEN") or getpass.getpass("Import token (hidden): ")
    if not token:raise SystemExit("Missing token")
    applied=skipped=0
    for i in range(0,len(rows),25):
        batch=rows[i:i+25]
        result=send(base,token,"/api/import-metadata","POST",json.dumps(batch,ensure_ascii=False).encode(),{"Content-Type":"application/json"})
        if result.get("accepted")!=len(batch) or "applied" not in result:raise RuntimeError("Unexpected import response")
        applied+=result["applied"];skipped+=result["skipped"]
        print(f"{i+len(batch):,}/{len(rows):,} checked; {applied:,} applied; {skipped:,} skipped",flush=True)
    print(f"Complete: {applied:,} applied, {skipped:,} skipped (already identical, unmatched asset/path, or protected verified metadata).")
if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError) as e:sys.exit(str(e))
