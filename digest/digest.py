#!/usr/bin/env python3
"""Weekly digest helper. No packages needed.
  python3 digest/digest.py collect OUT.json            new papers since the last digest, with abstracts
  python3 digest/digest.py save IN.json SUMMARIES.json checks the summaries and writes digests/<date>.json
"""
import datetime as dt, json, pathlib, re, sys, time, urllib.error, urllib.parse, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "digests"
FOCUS = {"physics": "physics", "learn": re.search(r"learn: '(.*?)', physics:", (ROOT / "app.js").read_text()).group(1)}  # same filter as the app
LOOKBACK = 60   # listings can lag, so look back two months and skip anything already covered
FIRST = 14      # the very first digest covers two weeks
SGT = dt.timezone(dt.timedelta(hours=8))

def get(url, body=None, tries=25):
    for i in range(tries):
        try:
            q = urllib.request.Request(url, data=body and json.dumps(body).encode(), headers={"Content-Type": "application/json", "User-Agent": "Paperfeed digest"})
            return json.load(urllib.request.urlopen(q, timeout=40))
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            code = getattr(e, "code", 0)
            if (code and code != 429 and code < 500) or i == tries - 1: raise
            time.sleep(min(2 + i, 8))

def load(name, default):
    f = OUT / name
    return json.loads(f.read_text()) if f.exists() else default

def collect(out):
    today = dt.datetime.now(SGT).date(); seen = load("seen.json", None); found = {}
    journals = json.loads((ROOT / "digest/journals.json").read_text())
    for focus in {j[2] for j in journals}:
        ids = "|".join(j[0] for j in journals if j[2] == focus); page = 1
        while True:
            f = f"primary_location.source.issn:{ids},from_publication_date:{today - dt.timedelta(LOOKBACK)},to_publication_date:{today},type:article|review" + (f",title_and_abstract.search:{FOCUS[focus]}" if focus else "")
            r = get("https://api.openalex.org/works?" + urllib.parse.urlencode({"filter": f, "per-page": 100, "page": page, "select": "doi,title,publication_date,primary_location,authorships,abstract_inverted_index"}))["results"]
            for w in r:
                if w["doi"] and w["title"]: found[w["doi"].split("doi.org/")[1].lower()] = w
            if len(r) < 100: break
            page += 1
    since = str(today - dt.timedelta(FIRST))
    new = [d for d, w in found.items() if (d not in seen["dois"] if seen else w["publication_date"] >= since)]
    skip = re.compile(r"^\W*(erratum|correction|corrigendum|retraction|publisher.s note|editorial|book review|front matter|issue information)", re.I)
    new = [d for d in new if not skip.search(found[d]["title"])]
    s2 = get("https://api.semanticscholar.org/graph/v1/paper/batch?fields=title,abstract,venue,year,publicationDate,authors,externalIds,openAccessPdf,publicationTypes,citationCount", {"ids": ["DOI:" + d for d in new]}) if new else []
    names = {j[0]: j[1] for j in journals}; papers = []
    for d, s in zip(new, s2):
        w = found[d]; s = s or {}; src = w["primary_location"]["source"]; issn = next((i for i in src["issn"] or [] if i in names), src["issn_l"]); ix = w.get("abstract_inverted_index") or {}
        text = " ".join(t for _, t in sorted((i, t) for t, p in ix.items() for i in p))
        papers.append({"doi": d, "issn": issn, "journal": names.get(issn, src["display_name"]), "abstract": max(s.get("abstract") or "", text, key=len),
            "paper": {"paperId": s.get("paperId"), "title": s.get("title") or w["title"], "authors": s.get("authors") or [{"authorId": None, "name": a["author"]["display_name"]} for a in w["authorships"]], "venue": names.get(issn, src["display_name"]), "year": int(w["publication_date"][:4]), "publicationDate": w["publication_date"], "externalIds": s.get("externalIds") or {"DOI": d}, "openAccessPdf": {"url": (s.get("openAccessPdf") or {}).get("url") or ""}, "citationCount": s.get("citationCount") or 0}})
    order = {j[0]: i for i, j in enumerate(journals)}; papers.sort(key=lambda p: (order.get(p["issn"], 99), p["paper"]["publicationDate"]))
    pathlib.Path(out).write_text(json.dumps({"date": str(today), "all": sorted(found), "papers": papers}, indent=1, ensure_ascii=False))
    print(f"{len(papers)} new papers, {sum(bool(p['abstract']) for p in papers)} with abstracts, {sum('ArXiv' in p['paper']['externalIds'] for p in papers)} on arXiv")
    for p in papers: print("-", p["journal"], "|", p["paper"]["publicationDate"], "|", p["paper"]["title"][:90])

def save(src, summaries):
    c = json.loads(pathlib.Path(src).read_text()); s = json.loads(pathlib.Path(summaries).read_text()); by = {x["doi"].lower(): x for x in s["papers"]}; want = {p["doi"] for p in c["papers"]}; bad = []
    if set(by) != want: bad.append(f"missing {sorted(want - set(by))}, unknown {sorted(set(by) - want)}")
    if want and not str(s.get("intro", "")).strip(): bad.append("intro is empty")
    if len(s.get("highlights", [])) > 3 or any(h["doi"].lower() not in want or not h["why"].strip() for h in s.get("highlights", [])): bad.append("highlights must be up to 3 papers from this digest, each with a why")
    out = []
    for p in c["papers"]:
        x = by.get(p["doi"], {})
        need = ["headline"] if x.get("basis") == "title" else ["headline", "question", "method", "findings", "matters"]
        if x.get("basis") not in ("full text", "abstract", "title"): bad.append(f"{p['doi']}: basis must be full text, abstract or title")
        if x.get("basis") == "title" and p["abstract"]: bad.append(f"{p['doi']}: has an abstract, so summarise it")
        if x.get("basis") == "abstract" and not p["abstract"]: bad.append(f"{p['doi']}: has no abstract")
        bad += [f"{p['doi']}: {k} is empty" for k in need if not str(x.get(k, "")).strip()]
        out.append({"doi": p["doi"], "issn": p["issn"], "journal": p["journal"], "paper": p["paper"], **{k: str(x[k]).strip() for k in ("basis", "headline", "question", "method", "findings", "matters") if x.get(k)}})
    if bad: sys.exit("Not saved:\n" + "\n".join(bad))
    OUT.mkdir(exist_ok=True); seen = load("seen.json", {"dois": []}); index = load("index.json", [])
    (OUT / "seen.json").write_text(json.dumps({"dois": sorted(set(seen["dois"]) | set(c["all"]))}, indent=0))
    if not out: return print("Nothing new this week; no digest written.")
    if any(i["date"] == c["date"] for i in index): sys.exit("A digest for this date already exists.")
    (OUT / f"{c['date']}.json").write_text(json.dumps({"date": c["date"], "intro": s["intro"].strip(), "highlights": s.get("highlights", []), "papers": out}, indent=1, ensure_ascii=False))
    (OUT / "index.json").write_text(json.dumps([{"date": c["date"], "count": len(out)}] + index, indent=1))
    print(f"Saved digests/{c['date']}.json with {len(out)} papers.")

if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["collect"] and len(a) == 2: collect(a[1])
    elif a[:1] == ["save"] and len(a) == 3: save(a[1], a[2])
    else: sys.exit(__doc__)
