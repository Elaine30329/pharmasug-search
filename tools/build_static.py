#!/usr/bin/env python3
"""Build the static GitHub Pages data files from pharmasug.db.

Usage:
    python3 tools/build_static.py --db /root/workspace/pharmasug/pharmasug.db \
        --out /root/workspace/pharmasug-site
"""
import argparse
import gzip
import json
import sqlite3
from collections import defaultdict
from datetime import date
from pathlib import Path


def write_json_gz(path: Path, obj) -> tuple[int, int]:
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with path.open("wb") as f:
        with gzip.GzipFile(fileobj=f, mode="wb", compresslevel=9, mtime=0) as gz:
            gz.write(raw)
    return len(raw), path.stat().st_size


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="/root/workspace/pharmasug/pharmasug.db")
    ap.add_argument("--out", default="/root/workspace/pharmasug-site")
    args = ap.parse_args()

    db = Path(args.db)
    out = Path(args.out)
    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        """SELECT id, year, code, section, section_zh, title, authors,
                  pdf_url, page_url, abstract, title_zh, abstract_zh, n_chars
           FROM papers ORDER BY year, id"""
    ).fetchall()
    bodies = defaultdict(dict)
    for r in con.execute("SELECT id, year, body FROM papers WHERE body IS NOT NULL AND body != ''"):
        bodies[int(r["year"])][str(r["id"])] = r["body"]
    con.close()

    papers = []
    for r in rows:
        papers.append({
            "id": r["id"],
            "year": r["year"],
            "code": r["code"],
            "section": r["section"],
            "section_zh": r["section_zh"],
            "title": r["title"],
            "authors": r["authors"],
            "pdf_url": r["pdf_url"],
            "page_url": r["page_url"],
            "abstract": r["abstract"],
            "title_zh": r["title_zh"],
            "abstract_zh": r["abstract_zh"],
            "n_chars": r["n_chars"],
        })

    # Count PDFs that are no longer downloadable and PDFs whose extracted
    # text is empty, using the original metadata and download tree.
    missing_pdf = 0
    no_text = 0
    metadata_path = db.parent / "papers.jsonl"
    pdf_root = db.parent / "pdfs"
    if metadata_path.exists() and pdf_root.exists():
        db_keys = {(int(r["year"]), r["code"]) for r in rows}
        with metadata_path.open(encoding="utf-8") as f:
            for line in f:
                m = json.loads(line)
                key = (int(m["year"]), m["code"])
                if not (pdf_root / str(key[0]) / f"{key[1]}.pdf").exists():
                    missing_pdf += 1
                elif key not in db_keys:
                    no_text += 1
    else:
        # The download report is the fallback authority for 404s.
        report = db.parent / "download_report.json"
        if report.exists():
            try:
                missing_pdf = len(json.loads(report.read_text(encoding="utf-8")))
            except Exception:
                missing_pdf = 0

    years = sorted({int(r["year"]) for r in rows})
    meta = {
        "generated": date.today().isoformat(),
        "stats": {
            "total": len(papers),
            "years": years,
            "title_zh": sum(1 for p in papers if p["title_zh"]),
            "abstract_zh": sum(1 for p in papers if p["abstract_zh"]),
            "body_chars": sum(len(v) for d in bodies.values() for v in d.values()),
            "body_years": len([y for y, d in bodies.items() if d]),
            "missing_pdf": missing_pdf,
            "no_text": no_text,
        },
        "papers": papers,
    }
    raw, gz = write_json_gz(out / "data" / "papers.json.gz", meta)
    print(f"papers.json.gz: {len(papers)} papers, {raw/1e6:.2f} MB raw, {gz/1e6:.2f} MB gz")

    total_raw = total_gz = 0
    for y in sorted(bodies):
        raw, gz = write_json_gz(out / "data" / "bodies" / f"{y}.json.gz", bodies[y])
        total_raw += raw
        total_gz += gz
        print(f"bodies/{y}.json.gz: {len(bodies[y])} papers, {raw/1e6:.2f} MB raw, {gz/1e6:.2f} MB gz")
    print(f"bodies total: {total_raw/1e6:.2f} MB raw, {total_gz/1e6:.2f} MB gz")


if __name__ == "__main__":
    main()
