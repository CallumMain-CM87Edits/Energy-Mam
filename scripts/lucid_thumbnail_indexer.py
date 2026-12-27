#!/usr/bin/env python3
"""Classic CSV-driven thumbnail pilot. No source writes or network uploads."""
import argparse
import csv
import datetime
import fcntl
import json
import re
import sqlite3
import subprocess
from pathlib import Path
from urllib.parse import urlsplit, unquote
from media_scope import ACTIVE, ARCHIVE, roots

DURATION = re.compile(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)")
VIDEO = re.compile(r"Stream #.+?Video:", re.I)
SAFE = re.compile(r"[A-Za-z0-9._-]+")
ID = re.compile(r"(\d+):(\d+)")

def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

def candidates(csv_path, filespace=ACTIVE):
    with csv_path.open(encoding="utf-8-sig", newline="") as handle:
        seen=set()
        for row in csv.DictReader(handle):
            path = re.sub(r"/+", "/", row["Full Path"])
            if row["Type"] != "file" or not path.startswith(roots(filespace)):
                continue
            if Path(path).suffix.lower() not in {".mov", ".mp4"}:
                continue
            url = urlsplit(row["Link"])
            match = ID.fullmatch(url.path.split("/")[2]) if url.path.startswith("/file/") and len(url.path.split("/"))==4 else None
            if url.scheme != "lucid" or url.netloc != filespace or not match or unquote(url.path.split("/")[-1])!=Path(path).name or url.query not in ("","reveal=true") or url.fragment:
                raise ValueError(f"Unexpected Classic link for {path}")
            if ".." in Path(path).parts:
                raise ValueError(f"Unsafe path: {path}")
            if match.group() in seen:raise ValueError("Duplicate filespace file ID: "+match.group())
            seen.add(match.group())
            yield path, url._replace(query="").geturl(), url.netloc, match.group(), "_".join(match.groups()) + ".jpg"

def run_ffmpeg(ffmpeg, args, timeout):
    return subprocess.run([ffmpeg, "-nostdin", "-hide_banner", *args],
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                          text=True, errors="replace", timeout=timeout)

def probe(ffmpeg, source, timeout):
    # FFmpeg exits nonzero because no output is requested; inspect header only.
    result = run_ffmpeg(ffmpeg, ["-i", str(source)], timeout)
    info = result.stderr
    match = DURATION.search(info)
    if not match or not any(VIDEO.search(line) and "attached pic" not in line.lower()
                            for line in info.splitlines()):
        raise ValueError("Unknown duration or no usable video stream")
    h, m, s = map(float, match.groups())
    return h*3600 + m*60 + s

def generate(ffmpeg, source, target, timeout):
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp.jpg")
    try:
        for seek in ("5", "0"):
            tmp.unlink(missing_ok=True)
            result = run_ffmpeg(ffmpeg, ["-loglevel", "error", "-y", "-ss", seek, "-i", str(source),
                "-map", "0:V:0", "-frames:v", "1", "-vf",
                "scale=480:270:force_original_aspect_ratio=decrease",
                "-q:v", "4", str(tmp)], timeout)
            if result.returncode == 0 and tmp.is_file() and tmp.stat().st_size:
                return tmp
        raise ValueError("FFmpeg did not produce a JPEG")
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("catalogue", type=Path)
    p.add_argument("mount", type=Path, help="Root of mounted Classic filespace, not Energy folder")
    p.add_argument("--filespace", choices=[ACTIVE,ARCHIVE], default=ACTIVE)
    p.add_argument("--output", type=Path)
    p.add_argument("--limit", type=int, default=0, help="Maximum new/changed attempts; 0 = unlimited")
    p.add_argument("--timeout", type=int, default=120)
    p.add_argument("--ffmpeg", help="Optional absolute executable path")
    p.add_argument("--list-only", action="store_true")
    args=p.parse_args()
    rows=list(candidates(args.catalogue,args.filespace))
    if args.output is None:args.output=Path.home()/"Downloads"/("Energy_Archive_Thumbnails_v1" if args.filespace==ARCHIVE else "Energy_Thumbnails_v2")
    print(f"Candidate MOV/MP4 files: {len(rows)}", flush=True)
    if args.list_only:
        return
    if not rows:raise SystemExit("No scoped candidates; check the CSV and filespace.")
    mount=args.mount.resolve()
    for root in roots(args.filespace):
        if (mount/root.strip("/")).is_symlink() or not (mount/root.strip("/")).is_dir():
            raise SystemExit(f"Missing source folder: {mount/root.strip('/')}")
    out=args.output.resolve()
    if out.is_relative_to(mount) or out.is_relative_to(Path("/Volumes")):
        raise SystemExit("Choose a local output folder outside the source mount.")
    if args.ffmpeg:
        ffmpeg=args.ffmpeg
    else:
        import imageio_ffmpeg
        ffmpeg=imageio_ffmpeg.get_ffmpeg_exe()
    out.mkdir(parents=True, exist_ok=True)
    with (out/".run.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another thumbnail run is active.")
        with sqlite3.connect(out/"state.sqlite3") as db:
            db.execute("""CREATE TABLE IF NOT EXISTS assets(
              key TEXT PRIMARY KEY, fingerprint TEXT, status TEXT, record TEXT)""")
            if db.execute("SELECT COUNT(*) FROM assets WHERE key NOT LIKE ?",(args.filespace+"/%",)).fetchone()[0]:
                raise SystemExit("Output contains another filespace; choose a separate folder.")
            counts=dict(created=0, short=0, skipped=0, failed=0)
            attempts=0
            for path, link, host, file_id, filename in rows:
                key=f"{host}/{file_id}"
                target=out/host/filename
                source=mount/path.lstrip("/")
                record=dict(asset_key=key, filespace=host, file_id=file_id, path=path,
                            direct_link=link, checked_at=now())
                tmp=None
                try:
                    if source.is_symlink() or source.resolve()!=source or not source.resolve().is_relative_to(mount):
                        raise ValueError("Source is outside mount or is a symlink")
                    st=source.stat()
                    fp=f"{st.st_size}:{st.st_mtime_ns}"
                    prev=db.execute("SELECT fingerprint,status,record FROM assets WHERE key=?", (key,)).fetchone()
                    if prev and prev[0]==fp and (prev[1]=="short" or (prev[1]=="created" and target.is_file())):
                        # Update catalogue location if moved/renamed, without decoding again.
                        old=json.loads(prev[2])
                        if old["path"] != path or old["direct_link"] != link:
                            old.update(path=path,direct_link=link,checked_at=now())
                            db.execute("UPDATE assets SET record=? WHERE key=?", (json.dumps(old),key))
                            db.commit()
                        counts["skipped"]+=1
                        continue
                    attempts+=1
                    duration=probe(ffmpeg,source,args.timeout)
                    record.update(duration_seconds=duration, size_bytes=st.st_size, modified_ns=st.st_mtime_ns)
                    if duration<=15:
                        status="short"
                        # Old derivative may remain on disk; the manifest will not point to it.
                    else:
                        tmp=generate(ffmpeg,source,target,args.timeout)
                        status="created"
                    end=source.stat()
                    if (end.st_size,end.st_mtime_ns)!=(st.st_size,st.st_mtime_ns):
                        raise ValueError("Source changed while processing; retry on next run")
                    if tmp:
                        tmp.replace(target)
                        record["thumbnail"]=str(target.relative_to(out))
                    record["status"]=status
                    db.execute("INSERT OR REPLACE INTO assets VALUES(?,?,?,?)",
                               (key,fp,status,json.dumps(record)))
                    db.commit()
                    counts[status]+=1
                    print(f"{status}: {file_id} {duration:.2f}s {path}",flush=True)
                except (OSError,ValueError,subprocess.TimeoutExpired) as exc:
                    counts["failed"]+=1
                    record.update(status="failed",error=str(exc))
                    db.execute("INSERT OR REPLACE INTO assets VALUES(?,?,?,?)",
                               (key,"","failed",json.dumps(record)))
                    db.commit()
                    print(f"failed: {path}: {exc}",flush=True)
                finally:
                    if tmp: tmp.unlink(missing_ok=True)
                if args.limit and attempts>=args.limit:
                    break
            # Snapshot manifest, atomically replaced; includes previous successfully processed assets.
            temp=out/"manifest.tmp"
            with temp.open("w",encoding="utf-8") as f:
                for (record,) in db.execute("SELECT record FROM assets ORDER BY key"):
                    f.write(record+"\n")
            temp.replace(out/"manifest.jsonl")
            print(json.dumps(counts),flush=True)

if __name__=="__main__":
    main()
