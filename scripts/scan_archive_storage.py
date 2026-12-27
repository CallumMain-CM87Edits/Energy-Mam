#!/usr/bin/env python3
"""Stat-only inventory of the two approved archive roots. No media decoding."""
import argparse, getpass, json, os, stat, sys
from pathlib import Path
from urllib.parse import urlsplit
from scan_storage import now
from media_scope import ARCHIVE, roots
from import_manifest import send

def scan(mount):
    if mount.is_symlink() or not mount.is_dir():raise ValueError("Archive mount missing or symlinked")
    start=now();groups=[]
    for prefix in roots(ARCHIVE):
        path=mount/prefix.strip("/")
        if path.is_symlink() or not path.is_dir():raise ValueError("Missing archive folder: "+str(path))
        count=size=errors=links=special=0
        stack=[path]
        while stack:
            folder=stack.pop()
            try:
                with os.scandir(folder) as entries:
                    for e in entries:
                        try:
                            s=e.stat(follow_symlinks=False)
                            if stat.S_ISLNK(s.st_mode):links+=1
                            elif stat.S_ISDIR(s.st_mode):stack.append(Path(e.path))
                            elif stat.S_ISREG(s.st_mode):count+=1;size+=s.st_size
                            else:special+=1
                        except OSError:errors+=1
            except OSError:errors+=1
        groups.append(dict(path=prefix.rstrip("/"),files=count,bytes=size,errors=errors,skipped_links=links,skipped_special=special))
    return dict(filespace=ARCHIVE,started_at=start,finished_at=now(),groups=groups)
def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("mount",type=Path);p.add_argument("--output",type=Path,default=Path("archive-storage-snapshot.json"));p.add_argument("--url");p.add_argument("--upload",action="store_true");a=p.parse_args()
    r=scan(a.mount.expanduser().absolute())
    for g in r["groups"]:print(f"{g['path']}: {g['files']:,} files, {g['bytes']/1e12:.3f} TB, {g['errors']} errors, {g['skipped_links']} links, {g['skipped_special']} special")
    a.output.write_text(json.dumps(r,indent=2)+"\n")
    if not a.upload:return
    u=urlsplit(a.url or "")
    if u.scheme!="https" or not u.hostname or u.username or u.password or u.path not in ("","/") or u.query or u.fragment:p.error("Exact HTTPS Worker origin required")
    print("Upload aggregate folder totals only to",a.url)
    if input("Type YES to upload: ")!="YES":return
    token=os.environ.get("MAM_IMPORT_TOKEN") or getpass.getpass("Import token (hidden): ")
    if not token:raise ValueError("Missing import token")
    print(send(a.url.rstrip("/"),token,"/api/import-archive-storage","POST",json.dumps(r).encode(),{"Content-Type":"application/json"}))
if __name__=="__main__":
    try:main()
    except (OSError,ValueError,RuntimeError) as e:sys.exit(str(e))
