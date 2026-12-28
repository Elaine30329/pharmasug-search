#!/usr/bin/env python3
"""Shared schema, enrichment, versioning and IO for the static site."""
from __future__ import annotations

import gzip
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable


SCHEMA_VERSION = 2

# Human-friendly topic buckets derived from the official proceedings sections.
TRACKS = {
    "standards": "数据标准与申报",
    "programming": "编程与教程",
    "stats": "统计与分析",
    "visualization": "可视化与报告",
    "ai": "人工智能",
    "opensource": "R / Python 与开源",
    "rwe": "真实世界证据",
    "datamgmt": "数据管理与质量",
    "leadership": "领导力与职业发展",
    "posters": "海报",
    "other": "其他",
}

TRACK_ORDER = list(TRACKS)

TRACK_RULES = [
    (re.compile(r"poster", re.I), "posters"),
    (re.compile(r"artificial intelligence|machine learning|\bai\b", re.I), "ai"),
    (re.compile(r"emerging technologies|open[ -]?source|r,? python|python", re.I), "opensource"),
    (re.compile(r"real[ -]?world|\brw[de]\b", re.I), "rwe"),
    (re.compile(
        r"data standards|cdisc|metadata|submission standards|study data integration|"
        r"regulatory|\bfda\b|pmda", re.I), "standards"),
    (re.compile(r"data management|data integrity|data quality", re.I), "datamgmt"),
    (re.compile(r"visuali[sz]|reporting|graphics", re.I), "visualization"),
    (re.compile(
        r"statistic|statistical|pharmacokinetic|pk/pd|pharmacolog|advanced analytics|"
        r"healthcare analytics|health outcomes|epidemiology", re.I), "stats"),
    (re.compile(
        r"management|leadership|career|freelancer|strategic implementation|"
        r"industry basics", re.I), "leadership"),
    (re.compile(
        r"programm|applications? development|coder|quick tips|quick programming|"
        r"technique|hands[- ]on|beyond the basics|tutorial|software demonstrations|solution development|"
        r"tools,? tech|technical techniques", re.I), "programming"),
    (re.compile(r"keynote|panel|iconsult|medical devices", re.I), "other"),
]

TAGS = {
    "sdtm": "SDTM",
    "adam": "ADaM",
    "cdisc": "CDISC",
    "define": "Define-XML",
    "sas": "SAS",
    "r": "R",
    "python": "Python",
    "ai": "AI/ML",
    "submission": "申报/监管",
    "stats": "统计分析",
    "quality": "数据质量",
    "visualization": "可视化",
    "rwe": "真实世界",
    "data_mgmt": "数据管理",
}

TAG_ORDER = list(TAGS)

TAG_RULES = [
    ("sdtm", re.compile(r"\bsdtm\b|sdtmig|study data tabulation model", re.I)),
    ("adam", re.compile(r"\badam\b|adamig|analysis data model", re.I)),
    ("cdisc", re.compile(r"\bcdisc\b|\bcdash\b|controlled terminology|define[- ]?xml|define\.xml", re.I)),
    ("define", re.compile(r"define[- ]?xml|define\.xml", re.I)),
    ("sas", re.compile(r"\bsas\b|sas macro|sas viya|\bproc\s+[a-z]|sas®", re.I)),
    ("r", re.compile(
        r"\brstudio\b|\btidyverse\b|\bshiny\b|\bpositron\b|\bin r\b|\busing r\b|"
        r"\br programming\b|\br package\b|\br packages\b|\bsas and r\b|\br and sas\b|"
        r"\br markdown\b|\br code\b|\bmlnr\b", re.I)),
    ("python", re.compile(r"\bpython\b|\bpandas\b|\bpyspark\b|\bseaborn\b|\bjupyter\b", re.I)),
    ("ai", re.compile(
        r"artificial intelligence|machine learning|\bai\b|a\.i\.|\bml\b|\bllm\b|"
        r"large language model|generative|chatgpt|agentic|deep learning|"
        r"neural network|copilot", re.I)),
    ("submission", re.compile(
        r"\bsubmission\b|\bfda\b|\bpmda\b|\bema\b|regulatory|marketing application|"
        r"\bnda\b|\bbla\b", re.I)),
    ("stats", re.compile(
        r"\bstatistic|survival analysis|bayesian|regression|sample size|power calculation|"
        r"multiplicity|mixed model|meta-analysis|propensity score|hypothesis test", re.I)),
    ("quality", re.compile(
        r"data quality|data integrity|validation|reconciliation|quality control|"
        r"\bqc\b|missing data|anomaly|data cleaning", re.I)),
    ("visualization", re.compile(
        r"visuali[sz]ation|dashboard|\bgraphics?\b|\bcharts?\b|\bplots?\b", re.I)),
    ("rwe", re.compile(
        r"real[- ]world|\brwe\b|\brwd\b|observational study|claims data|"
        r"electronic health record|\behr\b", re.I)),
    ("data_mgmt", re.compile(
        r"data management|data manager|database design|data entry|data review|"
        r"data cleaning|data collection", re.I)),
]

PAPER_FIELDS = (
    "id", "year", "code", "section", "track", "track_zh", "title", "authors",
    "pdf_url", "page_url", "abstract", "title_zh", "abstract_zh", "n_chars",
    "has_text", "pdf_status", "tags",
)


def generated_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def track_for(section: str) -> tuple[str, str]:
    text = str(section or "")
    for pat, ident in TRACK_RULES:
        if pat.search(text):
            return ident, TRACKS[ident]
    return "other", TRACKS["other"]


def tags_for(title: str, abstract: str = "") -> list[str]:
    text = str(title or "") + "\n" + str(abstract or "")
    found = [tag for tag, pat in TAG_RULES if pat.search(text)]
    found.sort(key=lambda t: TAG_ORDER.index(t) if t in TAG_ORDER else 999)
    return found


def clean_text(s: str) -> str:
    s = str(s or "").replace("\x00", " ")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n\s*\n+", "\n", s)
    return s.strip()


def extract_abstract(text: str) -> str:
    """Best-effort abstract extraction from extracted paper text."""
    t = clean_text(text)
    m = re.search(r"(?i)\babstract\b", t[:8000])
    if m:
        start = m.end()
        nl = t.find("\n", start)
        if nl != -1 and nl < start + 40:
            start = nl + 1
        tail = t[start:start + 4000]
        end = re.search(r"(?i)\n\s*(?:introduction|background|keywords|1\.\s*introduction|methods)\b", tail)
        if not (end and end.start() > 120):
            end = re.search(
                r"(?i)\n[ \t]*(?:(?:\d+[.)]?\s*)?(?:problem(?: statement)?|objectives?|aims?|approach|"
                r"data|discussion|results?|conclusions?|references|methodology|motivation|purpose))"
                r"[ \t]*\n", tail)
            if not end:
                end = re.search(r"\n[ \t]*[A-Z][A-Z0-9 &/,\-:]{2,40}[ \t]*\n", tail)
        if end and end.start() > 120:
            tail = tail[:end.start()]
        tail = clean_text(tail)
        if len(tail) > 100:
            return tail[:3000]
    return clean_text(t[:1500])


def normalize_paper(p: dict[str, Any]) -> dict[str, Any]:
    src = dict(p)
    if not src.get("track"):
        tid, tzh = track_for(src.get("section", ""))
        src["track"] = tid
        src["track_zh"] = tzh
    elif not src.get("track_zh"):
        src["track_zh"] = TRACKS.get(src["track"], src["track"])
    if "tags" not in src or src["tags"] is None:
        src["tags"] = tags_for(src.get("title", ""), src.get("abstract", ""))
    else:
        seen = set()
        tags = []
        for t in src["tags"]:
            if t and t not in seen:
                seen.add(t)
                tags.append(t)
        tags.sort(key=lambda t: TAG_ORDER.index(t) if t in TAG_ORDER else 999)
        src["tags"] = tags
    src["id"] = int(src.get("id", 0))
    src["year"] = int(src.get("year", 0))
    src["n_chars"] = int(src.get("n_chars", 0) or 0)
    src["has_text"] = bool(src.get("has_text", src.get("n_chars", 0) > 0))
    if not src.get("pdf_status"):
        src["pdf_status"] = "ok" if src["has_text"] else "missing_pdf"
    for key in ("code", "section", "title", "authors", "pdf_url", "page_url",
                "abstract", "title_zh", "abstract_zh"):
        src[key] = src.get(key) or ""
    return src


def canonical_papers(papers: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for p in papers:
        q = normalize_paper(p)
        out.append({k: q[k] for k in PAPER_FIELDS})
    out.sort(key=lambda p: (p["year"], p["id"]))
    return out


def canonical_bodies(bodies: dict[Any, dict[Any, str]]) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    for year, shard in bodies.items():
        items = sorted(
            ((str(k), str(v)) for k, v in shard.items()),
            key=lambda kv: (int(kv[0]) if kv[0].isdigit() else 0, kv[0]),
        )
        out[str(int(year))] = dict(items)
    return dict(sorted(out.items(), key=lambda kv: int(kv[0])))


def dump_json(obj: Any) -> bytes:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")


def write_gz(path: Path, raw: bytes) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as f:
        with gzip.GzipFile(fileobj=f, mode="wb", compresslevel=9, mtime=0) as gz:
            gz.write(raw)
    return path.stat().st_size


def read_gz(path: Path) -> Any:
    with gzip.open(path, "rb") as f:
        return json.loads(f.read().decode("utf-8"))


def body_versions(bodies: dict[str, dict[str, str]]) -> dict[str, str]:
    return {
        year: hashlib.sha256(dump_json(shard)).hexdigest()[:16]
        for year, shard in canonical_bodies(bodies).items()
    }


def compute_version(papers: list[dict[str, Any]], bodies: dict[Any, dict[Any, str]]) -> str:
    payload = {
        "schema": SCHEMA_VERSION,
        "papers": canonical_papers(papers),
        "body_versions": body_versions(canonical_bodies(bodies)),
    }
    return hashlib.sha256(dump_json(payload)).hexdigest()[:16]


def make_stats(papers: list[dict[str, Any]], bodies: dict[str, dict[str, str]]) -> dict[str, Any]:
    papers = canonical_papers(papers)
    years = sorted({p["year"] for p in papers})
    return {
        "total": len(papers),
        "years": years,
        "title_zh": sum(1 for p in papers if p["title_zh"]),
        "abstract_zh": sum(1 for p in papers if p["abstract_zh"]),
        "fulltext": sum(1 for p in papers if p["has_text"]),
        "body_chars": sum(len(v) for shard in bodies.values() for v in shard.values()),
        "body_years": sum(1 for shard in bodies.values() if shard),
        "missing_pdf": sum(1 for p in papers if p["pdf_status"] == "missing_pdf"),
        "no_text": sum(1 for p in papers if p["pdf_status"] == "no_text"),
    }


def write_site_data(
    out: Path,
    papers: Iterable[dict[str, Any]],
    bodies: dict[Any, dict[Any, str]],
    generated: str | None = None,
) -> dict[str, Any]:
    docs = canonical_papers(papers)
    body_map = canonical_bodies(bodies)
    body_vers = body_versions(body_map)
    version = compute_version(docs, body_map)
    generated = generated or generated_now()
    stats = make_stats(docs, body_map)

    # Bodies are written before metadata; the client can cache each year by its
    # own version without invalidating all full text when only one year changes.
    for year, shard in body_map.items():
        write_gz(out / "data" / "bodies" / f"{year}.json.gz", dump_json(shard))

    meta = {
        "schema": SCHEMA_VERSION,
        "version": version,
        "generated": generated,
        "stats": stats,
        "body_versions": body_vers,
        "papers": docs,
    }
    write_gz(out / "data" / "papers.json.gz", dump_json(meta))
    (out / "data").mkdir(parents=True, exist_ok=True)
    (out / "data" / "version.json").write_text(
        json.dumps(
            {
                "schema": SCHEMA_VERSION,
                "version": version,
                "generated": generated,
                "stats": stats,
            },
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        ),
        encoding="utf-8",
    )
    return meta


def load_meta(out: Path) -> dict[str, Any]:
    return read_gz(out / "data" / "papers.json.gz")


def load_site_data(out: Path) -> tuple[dict[str, Any], dict[str, dict[str, str]]]:
    meta = load_meta(out)
    bodies: dict[str, dict[str, str]] = {}
    for year in meta.get("body_versions", {}):
        path = out / "data" / "bodies" / f"{year}.json.gz"
        if path.exists():
            bodies[str(year)] = read_gz(path)
    return meta, bodies
