#!/usr/bin/env python3
"""Create a private, reviewable metadata CSV from a LucidLink Classic crawl.
No media reads, network calls or original file changes.
"""
import argparse
import csv
import datetime
import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit, unquote

CONFIG = Path(__file__).resolve().parents[1] / "config" / "project_rules.json"
FIELDS = ["asset_key", "source_path", "original_filename", "brand", "display_name",
          "project", "series", "companies", "people_filmed", "candidate_people", "project_people",
          "videographer", "location", "content_type", "production_stage",
          "recording_date", "keywords", "review_status", "evidence"]
MULTI = ("companies", "people_filmed", "candidate_people", "project_people", "keywords")
GENERIC_GROUPS = {"Daily Edit","Conferences","Reporter videos","EVOL","EVOL live",
    "EVOL  Riverside","In Focus","EFWD Events","Mega Moment","Editorial Interviews",
    "FWD Thinking","Breaking News","Studio Records","Stock images of EV Team"}
SERIES = {"EVOL":"Energy Voice Out Loud","EVOL live":"Energy Voice Out Loud",
          "EVOL  Riverside":"Energy Voice Out Loud","EVOL - Christmas Quiz":"Energy Voice Out Loud",
          "Social EVOL":"Energy Voice Out Loud","EFWD Events":"E-FWD Events"}
CITIES = {"aberdeen":"Aberdeen","edinburgh":"Edinburgh","hull":"Hull","liverpool":"Liverpool",
          "manchester":"Manchester","westminster":"Westminster","westminister":"Westminster",
          "montrose":"Montrose","ardersier":"Ardersier","dundee":"Dundee","brentford":"Brentford",
          "london":"London","milan":"Milan","dubai":"Dubai"}
def uniq(items):
    return list(dict.fromkeys(x.strip() for x in items if x and x.strip()))
def joined(items):
    return "; ".join(uniq(items))
def clean_label(s):
    s = re.sub(r"^Callum Main\s*[-–]\s*", "", s, flags=re.I)
    return s.replace("ONS2026","ONS 2026").replace("Westminister","Westminster").replace("Briding the Gap","Bridging the Gap").strip()
def matches(s, pattern):
    return bool(re.search(pattern,s,re.I))
def row_metadata(raw, rules):
    path = "/" + raw["Full Path"].strip("/")
    parts = path.strip("/").split("/")
    if raw["Type"] != "file" or not matches(parts[-1],r"\.(mp4|mov)$"):
        return None
    link = urlsplit(raw["Link"])
    from media_scope import ROOTS, ARCHIVE
    if link.hostname not in ROOTS or not path.startswith(ROOTS[link.hostname]):return None
    if link.hostname==ARCHIVE:parts=["Energy"]+parts
    linkparts = link.path.split("/")
    if link.scheme!="lucid" or not link.hostname or len(linkparts)<4 or not re.fullmatch(r"\d+:\d+",linkparts[2]) or unquote(linkparts[-1])!=parts[-1]:
        raise ValueError("Invalid LucidLink identity: "+path)
    key=link.hostname+"/"+linkparts[2]
    brand="Energy Voice" if parts[1]=="Energy Voice" else "E-FWD"
    folders=parts[2:-1]; filename=parts[-1]; stem=Path(filename).stem
    group=folders[0] if folders else ""
    series=SERIES.get(group,group if group in GENERIC_GROUPS else "")
    project_parts=folders[:2] if group in GENERIC_GROUPS and len(folders)>1 else folders[:1]
    prefix="/".join(parts[1:2]+project_parts)
    rule=next((rules["/".join(parts[1:1+n])] for n in range(len(folders)+1,1,-1) if "/".join(parts[1:1+n]) in rules), {}) if link.hostname!=ARCHIVE else {}
    project=rule.get("project",clean_label(project_parts[-1]) if project_parts else "")
    if group=="E-FWD Westminister 202": project="E-FWD Westminster"
    if group=="ONS2026": project="ONS 2026"
    if group=="ADIPEC 2026": project="ADIPEC 2026"
    evidence=["LucidLink crawl: folder and filename"]
    if rule: evidence.append("Curated project-prefix rule; association is not proof of appearance")
    company=rule.get("companies",[])
    candidates=rule.get("project_people",[])
    # Explicit two-or-more-token track names are stronger than project names,
    # but still require footage review. Do not resolve single-token labels.
    named_track=re.match(r"riverside_(.+?)_(?:raw(?:-synced)?-video|backup-video)(?:-|_)",stem,re.I)
    candidate_people=[]
    if named_track:
        label=re.sub(r"[_\s]+"," ",named_track.group(1)).strip()
        if re.fullmatch(r"[A-Za-z][A-Za-z .'-]+",label) and len(label.split())>=2:
            candidate_people=[label.title()]
    if re.match(r"John Swinney on ",stem,re.I):
        candidate_people.append("John Swinney")
    if group=="Stock images of EV Team" and len(folders)>1 and folders[1] in {"Ed Reed","Erikka Askeland","Floyd March","Jessica Davies","Michael Behr","Ryan Duff"}:
        candidates=[folders[1]]
    allfolders=" / ".join(folders)
    loc=rule.get("location","")
    if not loc:
        loc=next((label for city,label in CITIES.items() if matches(allfolders,r"\b"+re.escape(city)+r"\b")),"")
    # Explicit photographer folder only, never infer subject from photographer.
    videographer=rule.get("videographer","")
    if any(matches(x,r"^Callum Main\s*[-–]") for x in folders): videographer="Callum Main"
    elif any(matches(x,r"^Angus(?:\s|$)") for x in folders): videographer="Angus"
    # Specific child folder takes precedence over broad grouping.
    kind=""
    for folder in reversed(folders):
        if matches(folder,r"\bb[\s-]?roll\b"): kind="B-roll";break
        if matches(folder,r"\binterviews?\b"): kind="Interview";break
        if matches(folder,r"\b(?:drone|aerial)\b"): kind="Drone";break
        if matches(folder,r"\b(?:graphics|intro interviews)\b"): kind="Graphics";break
    if not kind:
        if group=="Stock video" or group=="EV Stock": kind="Stock footage"
        elif group=="Graphics":kind="Graphics"
        elif group=="Editorial Interviews":kind="Interview"
        elif series=="Energy Voice Out Loud":kind="Podcast"
        elif group=="Stock images of EV Team":kind="Staff footage"
        else:kind=rule.get("content_type","")
    stage=""
    if any(matches(x,r"^do not use\b|^obsolete\b") for x in folders):stage="Obsolete"
    elif any(matches(x,r"^prox(?:y|ies)$") for x in folders):stage="Proxy"
    elif matches(stem,r"(?:^|[ _-])proxy(?:$|[ _-])"):stage="Proxy"
    elif group=="Graphics":stage="Graphics"
    elif matches(stem,r"(?:^|[ _-])(?:approved|final|export)(?:$|[ _-])"):stage="Possible export"
    date=""
    d=re.match(r"DJI_(\d{8})\d{6}_",filename,re.I)
    if d:
        try: date=datetime.datetime.strptime(d.group(1),"%Y%m%d").date().isoformat()
        except ValueError: pass
    # Generic DJI name does not distinguish drones from Osmo/Pocket.
    keywords=list(rule.get("keywords",[]))
    if date: evidence.append("Date parsed from DJI filename (not verified capture time)")
    if matches(filename,r"^DJI_"):keywords.append("DJI")
    if matches(filename,r"^AdobeStock_"):keywords.append("Adobe Stock")
    if videographer:evidence.append("Videographer inferred from folder label")
    if candidates:evidence.append("Project people are unverified; no claim they appear in this clip")
    if candidate_people:evidence.append("Candidate person inferred from explicit named video track/title; not verified visually")
    # Context-rich display title, keep the complete camera ID separately.
    detail=[]
    for f in folders[len(project_parts):]:
        if matches(f,r"^day\s*\d+$|^external$|^internal$|^montrose playhouse$|^montrose fc$|^b[ -]?roll$|^interviews?$|^cam(?:era)?\s*[a-z0-9]+$"):
            detail.append(clean_label(f))
    if group in ("ONS2026","ADIPEC 2026") and len(folders)>1 and folders[1] not in detail:detail.insert(0,clean_label(folders[1]))
    if date and matches(stem,r"^DJI_"): clip="DJI "+stem.split("_")[-2] if re.fullmatch(r"DJI_\d{14}_\d+_D",stem,re.I) else stem
    else:clip=stem
    display=" – ".join(uniq([project,*detail,clip])) if project else stem
    return dict(asset_key=key,source_path=path,original_filename=filename,brand=brand,
        display_name=display,project=project,series=series,companies=joined(company),
        people_filmed="",candidate_people=joined(candidate_people),project_people=joined(candidates),videographer=videographer,
        location=loc,content_type=kind,production_stage=stage,recording_date=date,
        keywords=joined(keywords),review_status="needs_review" if candidates or candidate_people else "automatic",
        evidence="; ".join(evidence))
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("crawl",type=Path)
    p.add_argument("--output",type=Path,default=Path("metadata-review.csv"))
    p.add_argument("--rules",type=Path,default=CONFIG)
    a=p.parse_args()
    rules=json.loads(a.rules.read_text(encoding="utf-8"))
    rows=[];seen=set()
    with a.crawl.open(encoding="utf-8-sig",newline="") as f:
        for raw in csv.DictReader(f):
            r=row_metadata(raw,rules)
            if r:
                if r["asset_key"] in seen:raise ValueError("Duplicate asset key: "+r["asset_key"])
                seen.add(r["asset_key"]);rows.append(r)
    rows.sort(key=lambda r:(r["brand"],r["project"].casefold(),r["source_path"].casefold(),r["asset_key"]))
    # Prevent spreadsheet formula execution while preserving exact text on reimport.
    with a.output.open("w",encoding="utf-8-sig",newline="") as f:
        w=csv.DictWriter(f,fieldnames=FIELDS);w.writeheader()
        for r in rows:
            w.writerow({k:("'"+v if v.startswith(("=","+","-","@","\t","\r")) else v) for k,v in r.items()})
    print(f"{len(rows):,} assets; {sum(bool(r['companies']) for r in rows):,} with proposed company; {sum(bool(r['project_people']) for r in rows):,} with candidate project people; {sum(bool(r['candidate_people']) for r in rows):,} with named-track/title candidates; {sum(bool(r['people_filmed']) for r in rows):,} verified appearances.")
    print("Review CSV:",a.output)
if __name__=="__main__":main()
