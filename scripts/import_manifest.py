#!/usr/bin/env python3
"""Upload the existing local thumbnail manifest to an authorised pilot Worker."""
import argparse, datetime, getpass, hashlib, json, os, sys, time
from pathlib import Path
from urllib.request import Request, urlopen, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl): return None
OPENER = build_opener(NoRedirect())

def stamp(value):
    return datetime.datetime.fromisoformat(value.replace("Z","+00:00")).astimezone(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")

def send(base, token, path, method, data, headers=None):
    req=Request(base+path,data=data,method=method,headers={"Authorization":"Bearer "+token,"User-Agent":"Energy-MAM-Importer/1.1",**(headers or {})})
    for i in range(4):
        try:
            with OPENER.open(req,timeout=45) as r: return json.load(r)
        except HTTPError as e:
            detail=e.read(500).decode(errors="replace")
            if e.code not in (429,500,502,503,504) or i==3: raise RuntimeError(f"HTTP {e.code}: {detail}") from None
        except (URLError,TimeoutError) as e:
            if i==3: raise RuntimeError(str(e)) from None
        time.sleep(2**i)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder",type=Path,help="Energy_Thumbnails_v2 folder")
    p.add_argument("--url",help="Exact HTTPS Worker origin")
    p.add_argument("--limit",type=int,default=0,help="Select first N created records with previews for a pilot upload")
    p.add_argument("--dry-run",action="store_true")
    args=p.parse_args()
    root=args.folder.expanduser().resolve()
    records=[];seen=set()
    with (root/"manifest.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            r=json.loads(line)
            if r["asset_key"] in seen: raise ValueError("Duplicate asset key in manifest")
            seen.add(r["asset_key"])
            r["checked_at"]=stamp(r["checked_at"])
            if r.get("modified_ns") is not None:r["modified_ns"]=str(r["modified_ns"])
            if args.limit and r["status"]!="created":continue
            records.append(r)
            if args.limit and len(records)>=args.limit:break
    images={}
    for r in records:
        if r["status"]=="created":
            rel=r.get("thumbnail")
            if not rel:raise ValueError("Created record lacks thumbnail path: "+r["asset_key"])
            f=(root/rel).resolve()
            if not f.is_relative_to(root) or not f.is_file():raise ValueError("Missing or unsafe thumbnail: "+str(f))
            if f.stat().st_size>1024*1024:raise ValueError("Thumbnail exceeds 1 MiB: "+str(f))
            data=f.read_bytes()
            if not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9"):raise ValueError("Not a JPEG: "+str(f))
            images[r["asset_key"]]=(f,hashlib.sha256(data).hexdigest())
    print(f"{len(records)} catalogue records; {len(images)} JPEGs; {sum(f.stat().st_size for f,_ in images.values()):,} bytes",flush=True)
    if args.dry_run:return
    if not args.url:p.error("--url required unless --dry-run")
    u=urlsplit(args.url)
    if u.scheme!="https" or not u.hostname or u.username or u.password or u.path not in ("","/") or u.query or u.fragment:p.error("Specify an HTTPS origin only")
    base=args.url.rstrip("/")
    print("Destination:",base)
    if input("Upload approved internal metadata and JPEG previews? Type YES: ")!="YES":raise SystemExit("Cancelled")
    token=os.environ.get("MAM_IMPORT_TOKEN") or getpass.getpass("Import token (hidden): ")
    if not token:raise SystemExit("Missing token")
    for i in range(0,len(records),25):
        batch=records[i:i+25]
        send(base,token,"/api/import","POST",json.dumps(batch).encode(),{"Content-Type":"application/json"})
        print(f"Catalogue: {i+len(batch)}/{len(records)}",flush=True)
    for i,r in enumerate((r for r in records if r["asset_key"] in images),1):
        f,sha=images[r["asset_key"]]
        data=f.read_bytes()
        if hashlib.sha256(data).hexdigest()!=sha:raise RuntimeError("Thumbnail changed during upload: "+str(f))
        result=send(base,token,"/api/upload?"+urlencode({"asset":r["asset_key"],"checked_at":r["checked_at"]}),"PUT",data,{"Content-Type":"image/jpeg","X-Thumbnail-SHA256":sha})
        if i%25==0 or i==len(images): print(f"Previews: {i}/{len(images)}",flush=True)
    print("Import complete. Re-running the same manifest is safe; identical uploads are skipped.")
if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError) as e: sys.exit(str(e))
