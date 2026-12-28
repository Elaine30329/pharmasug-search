#!/usr/bin/env python3
"""Build versioned static site data from pharmasug.db.

Usage:
    python3 tools/build_static.py --db /root/workspace/pharmasug/pharmasug.db \
        --out /root/workspace/pharmasug-site
"""
from __future__ import annotations

import argparse
import sqlite3
from collections import defaultdict
from pathlib import Path

try:
    from site_data import tags_for, track_for, write_site_data
except ImportError:  # imported as tools.build_static
    from tools.site_data import tags_for, track_for, write_site_data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default="/root/workspace/pharmasug/pharmasug.db")
    ap.add_argument("--out", default="/root/workspace/pharmasug-site")
    args = ap.parse_args()

    db = Path(args.db)
    out = Path(args.out)
    pdf_root = db.parent / "pdfs"

    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        """SELECT id, year, code, section, title, authors, pdf_url, page_url,
                  abstract, title_zh, abstract_zh, body
           FROM papers ORDER BY year, id"""
    ).fetchall()
    con.close()

    papers = []
    bodies: dict[int, dict[str, str]] = defaultdict(dict)
    for r in rows:
        body = r["body"] or ""
        has_text = bool(body.strip())
        pdf_exists = (pdf_root / str(r["year"]) / f"{r['code']}.pdf").exists()
        if has_text:
            pdf_status = "ok"
        elif pdf_exists:
            pdf_status = "no_text"
        else:
            pdf_status = "missing_pdf"
        if has_text:
            bodies[int(r["year"])][str(r["id"])] = body
        track_id, track_zh = track_for(r["section"])
        abstract = r["abstract"] or ""
        papers.append({
            "id": r["id"],
            "year": r["year"],
            "code": r["code"],
            "section": r["section"],
            "track": track_id,
            "track_zh": track_zh,
            "title": r["title"],
            "authors": r["authors"],
            "pdf_url": r["pdf_url"],
            "page_url": r["page_url"],
            "abstract": abstract,
            "title_zh": r["title_zh"] or "",
            "abstract_zh": r["abstract_zh"] or "",
            "n_chars": len(body),
            "has_text": has_text,
            "pdf_status": pdf_status,
            "tags": tags_for(r["title"], abstract),
        })

    meta = write_site_data(out, papers, dict(bodies))
    print(f"papers: {meta['stats']['total']} (fulltext {meta['stats']['fulltext']}, "
          f"PDF 404 {meta['stats']['missing_pdf']}, no text {meta['stats']['no_text']})")
    print(f"version: {meta['version']} generated: {meta['generated']}")
    print("bodies: " + ", ".join(
        f"{y}:{len(bodies.get(y, {}))}" for y in sorted(bodies)
    ))


if __name__ == "__main__":
    main()
