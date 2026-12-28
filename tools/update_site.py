#!/usr/bin/env python3
"""Incrementally update the static PharmaSUG search data from the official site.

State lives in the site's own ``data/`` directory (no SQLite dependency):

* fetch/parse the official proceedings pages (offline HTML is supported),
* add new papers with the next free id and update changed metadata,
* download/extract text only for papers that still lack full text,
* translate only missing Chinese titles/abstracts,
* write versioned data only when the content hash changes (unless
  ``--force-write``), keeping existing metadata, translations and bodies.
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence

import requests
from bs4 import BeautifulSoup

try:  # running as ``python3 tools/update_site.py``
    import translate_web
    from site_data import (
        canonical_bodies,
        canonical_papers,
        compute_version,
        extract_abstract,
        load_site_data,
        make_stats,
        tags_for,
        track_for,
        write_site_data,
    )
except ImportError:  # imported as ``tools.update_site``
    from tools import translate_web
    from tools.site_data import (  # type: ignore
        canonical_bodies,
        canonical_papers,
        compute_version,
        extract_abstract,
        load_site_data,
        make_stats,
        tags_for,
        track_for,
        write_site_data,
    )


BASE_URL = "https://pharmasug.org"
PAGE_URL_OLD = BASE_URL + "/conferences/{year}-proceedings/"
PAGE_URL_NEW = BASE_URL + "/conferences/pharmasug-{year}-us/conference-proceedings/"
CODE_RE = re.compile(r"^\s*([A-Z]{2,3}-?\d+[A-Z]?)\.\s*")

SOURCE_TIMEOUT = 30.0
SOURCE_RETRIES = 1
PDF_TIMEOUT = 60.0
PDF_RETRIES = 1
TITLE_BATCH = 20
TRANSLATE_WORKERS = 8


class SourceError(RuntimeError):
    """The proceedings pages could not be fetched/parsed as a whole."""


def canonical_page_url(year: int) -> str:
    if year <= 2021:
        return PAGE_URL_OLD.format(year=year)
    return PAGE_URL_NEW.format(year=year)


def _candidate_page_urls(year: int) -> list[str]:
    old = PAGE_URL_OLD.format(year=year)
    new = PAGE_URL_NEW.format(year=year)
    # Both URL layouts are tried for every year; the historical cutoff is only
    # used to pick which one is preferred when both yield papers.
    return [old, new] if year <= 2021 else [new, old]


def _absolute_url(href: str) -> str:
    href = href.strip()
    if href.startswith("http://") or href.startswith("https://"):
        return href
    if href.startswith("//"):
        return "https:" + href
    if href.startswith("/"):
        return BASE_URL + href
    return BASE_URL + "/" + href


def _page_year(url: str) -> int | None:
    """Return the conference year embedded in a proceedings page URL."""
    match = re.search(
        r"/conferences/(?:pharmasug-)?((?:19|20)\d{2})(?:[-/])",
        str(url or ""),
    )
    return int(match.group(1)) if match else None


def _pdf_year(url: str) -> int | None:
    """Return the year embedded in a /proceedings/<year>/ PDF URL."""
    match = re.search(r"/proceedings/((?:19|20)\d{2})/", str(url or ""))
    return int(match.group(1)) if match else None


def _wrong_year_entries(entries: Sequence[dict[str, Any]], year: int) -> list[dict[str, Any]]:
    """Entries whose PDF URL explicitly belongs to a different year."""
    wrong: list[dict[str, Any]] = []
    for entry in entries:
        pdf_year = _pdf_year(str(entry.get("pdf_url") or ""))
        if pdf_year is not None and pdf_year != int(year):
            wrong.append(entry)
    return wrong


def parse_proceedings_html(html: str, year: int, page_url: str) -> list[dict[str, Any]]:
    """Parse one conference proceedings page into paper metadata dicts.

    The parsing rules intentionally mirror ``pharmasug/crawl.py``: entries are
    ``p`` elements following the section ``h3`` inside ``div#main`` (or body),
    the paper title is the first PDF link, and the remaining text is authors.
    """
    soup = BeautifulSoup(html, "lxml")
    content = soup.find("div", id="main") or soup.body or soup
    entries: list[dict[str, Any]] = []
    for h3 in content.find_all("h3"):
        section = h3.get_text(" ", strip=True)
        for sibling in h3.find_next_siblings():
            if sibling.name == "h3":
                break
            if sibling.name != "p":
                continue
            text = sibling.get_text("\n", strip=True)
            match = CODE_RE.search(text)
            if not match:
                continue
            code = match.group(1)
            link = sibling.find("a", href=True)
            if not link or not str(link["href"]).lower().endswith(".pdf"):
                continue
            title = link.get_text(" ", strip=True)
            if not title:
                continue
            rest = text[match.end():]
            if rest.startswith(code):
                rest = rest[len(code):].lstrip(". ").lstrip()
            pos = rest.find(title)
            authors = rest[pos + len(title):] if pos >= 0 else rest
            authors = authors.replace("\n", " | ").strip(" |")
            authors = re.sub(r"\s+", " ", authors)
            entries.append({
                "year": int(year),
                "section": section,
                "code": code,
                "title": title,
                "authors": authors,
                "pdf_url": _absolute_url(str(link["href"])),
                "page_url": page_url,
            })
    seen: set[tuple[int, str]] = set()
    unique: list[dict[str, Any]] = []
    for entry in entries:
        key = (entry["year"], entry["code"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(entry)
    return unique


def _fetch_page(session: requests.Session, url: str, timeout: float = SOURCE_TIMEOUT,
                retries: int = SOURCE_RETRIES) -> tuple[str | None, str | None, str | None]:
    last_error = "request failed"
    for attempt in range(retries + 1):
        try:
            response = session.get(url, timeout=timeout)
            if response.status_code == 404:
                return None, None, "http 404"
            if 400 <= response.status_code < 500 and response.status_code != 429:
                return None, None, f"http {response.status_code}"
            response.raise_for_status()
            return (
                response.content.decode("utf-8", errors="ignore"),
                str(response.url or url),
                None,
            )
        except requests.RequestException as exc:  # type: ignore[attr-defined]
            last_error = f"{type(exc).__name__}: {exc}"
            if attempt < retries:
                time.sleep(1.0 + attempt)
    return None, None, last_error


def _fetch_year_online(year: int, session: requests.Session,
                       timeout: float) -> tuple[list[dict[str, Any]], str | None, str | None]:
    reasons: list[str] = []
    parsed: list[tuple[str, list[dict[str, Any]]]] = []
    for url in _candidate_page_urls(year):
        html, final_url, error = _fetch_page(session, url, timeout=timeout)
        if html is None:
            reasons.append(f"{url}: {error}")
            continue
        resolved_url = final_url or url
        page_year = _page_year(resolved_url)
        if page_year is not None and page_year != year:
            reasons.append(f"{url}: redirected to {resolved_url} (year {page_year})")
            continue
        try:
            entries = parse_proceedings_html(html, year, resolved_url)
        except Exception as exc:  # noqa: BLE001
            reasons.append(f"{url}: parse error {exc!r}")
            continue
        wrong = _wrong_year_entries(entries, year)
        if wrong:
            first = wrong[0]
            reasons.append(
                f"{url}: {len(wrong)} PDF link(s) point to other years "
                f"(first: {first.get('code')} -> {first.get('pdf_url')})"
            )
            continue
        if entries:
            parsed.append((resolved_url, entries))
        else:
            reasons.append(f"{url}: no papers parsed")
    if parsed:
        url, entries = parsed[0]
        return entries, url, None
    return [], None, "; ".join(reasons) or "no papers parsed"


def collect_source(data_years: set[int], source_dir: Path | None,
                   timeout: float = SOURCE_TIMEOUT) -> dict[int, list[dict[str, Any]]]:
    """Load every relevant year, requiring pages for years already in the data."""
    if data_years:
        min_year, max_year = min(data_years), max(data_years)
    else:
        min_year, max_year = 2011, datetime.now(timezone.utc).year
    years = range(min_year, max_year + 2)  # existing years + one future year

    entries_by_year: dict[int, list[dict[str, Any]]] = {}
    session: requests.Session | None = None
    if source_dir is None:
        session = requests.Session()
        session.headers.update({"User-Agent": translate_web.UA})
    try:
        for year in years:
            required = year in data_years
            if source_dir is not None:
                page_path = source_dir / f"{year}.html"
                if not page_path.exists():
                    message = f"missing offline page {page_path}"
                    if required:
                        raise SourceError(f"year {year}: {message}")
                    print(f"NOTE: source {year} not available: {message}", file=sys.stderr)
                    continue
                try:
                    html = page_path.read_text(encoding="utf-8", errors="ignore")
                    entries = parse_proceedings_html(html, year, canonical_page_url(year))
                except Exception as exc:  # noqa: BLE001
                    message = f"failed to parse {page_path}: {exc}"
                    if required:
                        raise SourceError(f"year {year}: {message}") from exc
                    print(f"NOTE: source {year} not available: {message}", file=sys.stderr)
                    continue
                wrong = _wrong_year_entries(entries, year)
                if wrong:
                    first = wrong[0]
                    message = (
                        f"{len(wrong)} PDF link(s) in {page_path} point to other years "
                        f"(first: {first.get('code')} -> {first.get('pdf_url')})"
                    )
                    if required:
                        raise SourceError(f"year {year}: {message}")
                    print(f"NOTE: source {year} not available: {message}", file=sys.stderr)
                    continue
                if not entries:
                    message = f"no papers parsed from {page_path}"
                    if required:
                        raise SourceError(f"year {year}: {message}")
                    print(f"NOTE: source {year} not available: {message}", file=sys.stderr)
                    continue
            else:
                assert session is not None
                entries, _url, error = _fetch_year_online(year, session, timeout)
                if not entries:
                    message = error or "no papers parsed"
                    if required:
                        raise SourceError(f"year {year}: {message}")
                    print(f"NOTE: source {year} not available: {message}", file=sys.stderr)
                    continue
            entries_by_year[year] = entries
    finally:
        if session is not None:
            session.close()
    if not entries_by_year:
        raise SourceError("no proceedings pages could be parsed")
    return entries_by_year


def _fetch_pdf_text(url: str, session: requests.Session, tmpdir: str,
                    label: str, timeout: float = PDF_TIMEOUT,
                    retries: int = PDF_RETRIES) -> tuple[str, str, str]:
    """Return ``(status, text, detail)``; status is ok/no_text/missing_pdf."""
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", str(label)) or "paper"
    pdf_path = Path(tmpdir) / f"{safe}.pdf"
    txt_path = Path(tmpdir) / f"{safe}.txt"
    try:
        last_error = "download failed"
        for attempt in range(retries + 1):
            try:
                with session.get(url, timeout=(10, timeout), stream=True) as response:
                    if response.status_code == 404:
                        return "missing_pdf", "", "http 404"
                    if 400 <= response.status_code < 500 and response.status_code != 429:
                        return "missing_pdf", "", f"http {response.status_code}"
                    response.raise_for_status()
                    with pdf_path.open("wb") as output:
                        for chunk in response.iter_content(chunk_size=1 << 16):
                            if chunk:
                                output.write(chunk)
                if not pdf_path.exists() or pdf_path.stat().st_size == 0:
                    last_error = "empty response"
                else:
                    with pdf_path.open("rb") as pdf:
                        head = pdf.read(1024)
                    if b"%PDF" not in head:
                        last_error = "response was not a PDF"
                    else:
                        last_error = ""
                        break
            except requests.RequestException as exc:  # type: ignore[attr-defined]
                last_error = f"{type(exc).__name__}: {exc}"
            if attempt < retries:
                time.sleep(1.0 + attempt)
        if last_error:
            return "missing_pdf", "", last_error

        try:
            process = subprocess.run(
                ["pdftotext", "-layout", str(pdf_path), str(txt_path)],
                capture_output=True,
                timeout=120,
            )
        except subprocess.TimeoutExpired:
            return "no_text", "", "pdftotext timeout"
        except OSError:
            # Missing/broken poppler is a run-level problem, not a missing paper.
            raise
        if process.returncode != 0:
            detail = (process.stderr or b"").decode("utf-8", errors="ignore").strip()
            return "no_text", "", f"pdftotext rc={process.returncode}: {detail[:200]}"
        text = (
            txt_path.read_text(encoding="utf-8", errors="ignore")
            if txt_path.exists()
            else ""
        )
        if not text.strip():
            return "no_text", "", "empty text"
        return "ok", text, ""
    finally:
        for path in (pdf_path, txt_path):
            try:
                path.unlink()
            except FileNotFoundError:
                pass


def ingest_text(paper: dict[str, Any], text: str, bodies: dict[str, dict[str, str]]) -> bool:
    """Attach extracted text to a paper; clear abstract_zh when abstract changes."""
    changed = False
    shard = bodies.setdefault(str(int(paper["year"])), {})
    paper_id = str(int(paper["id"]))
    if shard.get(paper_id) != text:
        shard[paper_id] = text
        changed = True
    abstract = extract_abstract(text)
    if (paper.get("abstract") or "") != abstract:
        paper["abstract"] = abstract
        # A changed abstract must be translated again.
        paper["abstract_zh"] = ""
        changed = True
    if int(paper.get("n_chars") or 0) != len(text):
        paper["n_chars"] = len(text)
        changed = True
    if not paper.get("has_text") or paper.get("pdf_status") != "ok":
        paper["has_text"] = True
        paper["pdf_status"] = "ok"
        changed = True
    return changed


def set_pdf_failure(paper: dict[str, Any], status: str) -> bool:
    """Record a paper without usable text; existing abstract is left untouched."""
    changed = False
    if paper.get("has_text") or int(paper.get("n_chars") or 0) != 0:
        paper["has_text"] = False
        paper["n_chars"] = 0
        changed = True
    if paper.get("pdf_status") != status:
        paper["pdf_status"] = status
        changed = True
    return changed


def _pending_translations(papers: Sequence[dict[str, Any]]):
    titles = [
        p for p in papers
        if not str(p.get("title_zh") or "").strip() and str(p.get("title") or "").strip()
    ]
    abstracts = [
        p for p in papers
        if not str(p.get("abstract_zh") or "").strip() and str(p.get("abstract") or "").strip()
    ]
    return titles, abstracts


def translate_titles(papers: Sequence[dict[str, Any]], batch: int = TITLE_BATCH,
                     workers: int = TRANSLATE_WORKERS) -> dict[str, int]:
    pending, _ = _pending_translations(papers)
    stats = {"attempted": len(pending), "translated": 0, "failed": 0}
    if not pending:
        return stats
    chunks = [pending[i:i + batch] for i in range(0, len(pending), batch)]

    def work(chunk: list[dict[str, Any]]):
        texts = [str(paper.get("title") or "").strip() for paper in chunk]
        try:
            return translate_web.translate(texts, "en", "zh")
        except Exception as exc:  # noqa: BLE001
            print(f"WARN title translation batch failed: {exc!r}", file=sys.stderr)
            return None

    with ThreadPoolExecutor(max_workers=max(1, min(workers, len(chunks)))) as pool:
        futures = {pool.submit(work, chunk): chunk for chunk in chunks}
        for future in as_completed(futures):
            chunk = futures[future]
            try:
                results = future.result()
            except Exception as exc:  # noqa: BLE001
                print(f"WARN title translation worker failed: {exc!r}", file=sys.stderr)
                results = None
            if not isinstance(results, list) or len(results) != len(chunk):
                stats["failed"] += len(chunk)
                continue
            for paper, translated in zip(chunk, results):
                value = translate_web.tidy(translated if isinstance(translated, str) else None)
                if value:
                    paper["title_zh"] = value
                    stats["translated"] += 1
                else:
                    stats["failed"] += 1
    return stats


def translate_abstracts(papers: Sequence[dict[str, Any]],
                        workers: int = TRANSLATE_WORKERS) -> dict[str, int]:
    _, pending = _pending_translations(papers)
    stats = {"attempted": len(pending), "translated": 0, "failed": 0}
    if not pending:
        return stats

    def work(paper: dict[str, Any]):
        source = str(paper.get("abstract") or "").strip()
        try:
            result = translate_web.translate([source], "en", "zh")
            return result[0] if result else None
        except Exception as exc:  # noqa: BLE001
            print(f"WARN abstract translation failed for id {paper.get('id')}: {exc!r}",
                  file=sys.stderr)
            return None

    with ThreadPoolExecutor(max_workers=max(1, min(workers, len(pending)))) as pool:
        futures = {pool.submit(work, paper): paper for paper in pending}
        for future in as_completed(futures):
            paper = futures[future]
            try:
                translated = future.result()
            except Exception as exc:  # noqa: BLE001
                print(f"WARN abstract translation worker failed: {exc!r}", file=sys.stderr)
                translated = None
            value = translate_web.tidy(translated if isinstance(translated, str) else None)
            if value:
                paper["abstract_zh"] = value
                stats["translated"] += 1
            else:
                stats["failed"] += 1
    return stats


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Incrementally update PharmaSUG site data from the official proceedings.",
    )
    parser.add_argument(
        "--repo",
        default=str(Path(__file__).resolve().parent.parent),
        help="Path to the static site repository (default: parent of tools/).",
    )
    parser.add_argument(
        "--source-dir",
        help="Offline directory containing <year>.html proceedings pages.",
    )
    parser.add_argument(
        "--no-download",
        action="store_true",
        help="Do not download PDFs or extract text; only update metadata/translations.",
    )
    parser.add_argument(
        "--no-translate",
        action="store_true",
        help="Do not call the translation endpoints; leave missing Chinese fields empty.",
    )
    parser.add_argument(
        "--force-write",
        action="store_true",
        help="Rewrite data files even when the content version is unchanged.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help=(
            "Report metadata changes without writing files; also skips PDF "
            "downloads and translations so it stays offline-friendly."
        ),
    )
    parser.add_argument(
        "--repair",
        action="store_true",
        help=(
            "Explicitly retry papers that still lack full text (this is already "
            "the default; useful for manual repair runs with --force-write)."
        ),
    )
    return parser


def _recompute_taxonomy(papers: Sequence[dict[str, Any]]) -> None:
    for paper in papers:
        track, track_zh = track_for(str(paper.get("section") or ""))
        paper["track"] = track
        paper["track_zh"] = track_zh
        paper["tags"] = tags_for(
            str(paper.get("title") or ""),
            str(paper.get("abstract") or ""),
        )


def _make_summary(old_papers, papers, bodies, old_version, new_version,
                  changes, added, metadata_updated, title_stats, abstract_stats,
                  download_stats, args, wrote, written_meta, source_years, source_entries,
                  translation_skipped_note) -> str:
    final_stats = make_stats(papers, bodies)
    lines = ["PharmaSUG site update summary"]
    mode = "dry-run" if args.dry_run else "write"
    lines.append(f"mode: {mode}")
    if args.repair:
        lines.append("repair: yes (papers without full text are always retried)")
    if args.source_dir:
        lines.append(f"source: offline {args.source_dir}")
    else:
        lines.append("source: online pharmasug.org")
    lines.append(
        f"source entries: {len(source_entries)} from {len(source_years)} year(s)"
    )
    lines.append(f"papers: {len(old_papers)} -> {len(papers)} (added {added})")
    lines.append(f"metadata updated: {metadata_updated}")
    if translation_skipped_note:
        lines.append(f"translations: skipped ({translation_skipped_note})")
    else:
        lines.append(
            "translations: "
            f"titles {title_stats['translated']}/{title_stats['attempted']} "
            f"(failed {title_stats['failed']}), "
            f"abstracts {abstract_stats['translated']}/{abstract_stats['attempted']} "
            f"(failed {abstract_stats['failed']})"
        )
    if args.no_download or args.dry_run:
        reason = "dry-run" if args.dry_run else "--no-download"
        lines.append(f"pdf download: skipped ({reason})")
    else:
        lines.append(
            "pdf download: "
            f"attempted {download_stats['attempted']} "
            f"(ok {download_stats['ok']}, missing_pdf {download_stats['missing_pdf']}, "
            f"no_text {download_stats['no_text']})"
        )
    lines.append(
        "status totals: "
        f"fulltext {final_stats['fulltext']}, missing_pdf {final_stats['missing_pdf']}, "
        f"no_text {final_stats['no_text']}"
    )
    lines.append(
        f"version: {old_version} -> {new_version} "
        f"({'changed' if old_version != new_version else 'unchanged'})"
    )
    lines.append(f"changes: {changes}")
    if args.dry_run:
        lines.append("wrote: no (dry-run)")
    elif wrote:
        generated = (written_meta or {}).get("generated", "")
        lines.append(f"wrote: yes (generated {generated})")
    else:
        lines.append("wrote: no (content unchanged; use --force-write to rewrite)")
    return "\n".join(lines)


def run(args: argparse.Namespace) -> int:
    repo = Path(args.repo).expanduser().resolve()
    source_dir = Path(args.source_dir).expanduser().resolve() if args.source_dir else None
    if not (repo / "data" / "papers.json.gz").exists():
        print(f"ERROR: {repo} does not look like a site repo (data/papers.json.gz missing)",
              file=sys.stderr)
        return 2
    if source_dir is not None and not source_dir.is_dir():
        print(f"ERROR: --source-dir is not a directory: {source_dir}", file=sys.stderr)
        return 2
    if args.dry_run and args.force_write:
        print("NOTE: --dry-run wins over --force-write; files will not be written.",
              file=sys.stderr)

    meta, loaded_bodies = load_site_data(repo)
    raw_papers = meta.get("papers") or []
    old_papers = canonical_papers(raw_papers)
    old_bodies = canonical_bodies(loaded_bodies)
    bodies = {str(year): dict(shard) for year, shard in old_bodies.items()}
    # Fail rather than silently dropping a body shard that metadata expects.
    for year in meta.get("body_versions", {}):
        if str(year) not in bodies:
            print(f"ERROR: data/bodies/{year}.json.gz is missing", file=sys.stderr)
            return 2
    old_version = str(meta.get("version") or compute_version(old_papers, old_bodies))

    papers = [dict(paper) for paper in old_papers]
    for paper in papers:
        body = bodies.get(str(paper["year"]), {}).get(str(paper["id"]))
        if body is not None and body.strip():
            paper["has_text"] = True
            paper["pdf_status"] = "ok"
            paper["n_chars"] = len(body)
        else:
            if paper.get("has_text") or int(paper.get("n_chars") or 0):
                paper["has_text"] = False
                paper["n_chars"] = 0
                if paper.get("pdf_status") == "ok":
                    paper["pdf_status"] = "missing_pdf"

    data_years = {int(paper["year"]) for paper in papers}
    try:
        entries_by_year = collect_source(data_years, source_dir)
    except SourceError as exc:
        print(f"ERROR: source fetch/parse failed: {exc}", file=sys.stderr)
        return 2
    source_entries = [
        entry
        for year in sorted(entries_by_year)
        for entry in entries_by_year[year]
    ]

    by_key = {(int(p["year"]), str(p["code"])): p for p in papers}
    used_ids = {int(p["id"]) for p in papers}
    next_id = max(used_ids, default=0) + 1
    added = 0
    metadata_updated = 0
    for source in source_entries:
        key = (int(source["year"]), str(source["code"]))
        paper = by_key.get(key)
        if paper is None:
            while next_id in used_ids:
                next_id += 1
            paper = {
                "id": next_id,
                "year": key[0],
                "code": key[1],
                "section": source["section"],
                "track": "",
                "track_zh": "",
                "title": source["title"],
                "authors": source["authors"],
                "pdf_url": source["pdf_url"],
                "page_url": source["page_url"],
                "abstract": "",
                "title_zh": "",
                "abstract_zh": "",
                "n_chars": 0,
                "has_text": False,
                "pdf_status": "missing_pdf",
                "tags": [],
            }
            papers.append(paper)
            by_key[key] = paper
            used_ids.add(next_id)
            next_id += 1
            added += 1
            continue
        paper_changed = False
        for field in ("section", "title", "authors", "pdf_url", "page_url"):
            new_value = str(source.get(field) or "")
            if str(paper.get(field) or "") != new_value:
                if field == "title":
                    # The title changed: its Chinese translation is stale.
                    paper["title_zh"] = ""
                paper[field] = new_value
                paper_changed = True
        if paper_changed:
            metadata_updated += 1

    download_stats = {"attempted": 0, "ok": 0, "missing_pdf": 0, "no_text": 0}
    non_404_failures: list[str] = []
    if not args.no_download and not args.dry_run:
        # The default already retries every paper without full text, so a
        # --repair run has the same candidate set; the flag is an explicit
        # manual-operation alias.
        candidates = [paper for paper in papers if not paper.get("has_text")]
        if candidates and not shutil.which("pdftotext"):
            print(
                "ERROR: pdftotext not found; install poppler-utils (or use --no-download).",
                file=sys.stderr,
            )
            return 2
        session = requests.Session()
        session.headers.update({"User-Agent": translate_web.UA})
        try:
            with tempfile.TemporaryDirectory(prefix="pharmasug-update-") as tmpdir:
                for paper in candidates:
                    download_stats["attempted"] += 1
                    label = f"{paper['year']}-{paper['code']}"
                    try:
                        status, text, detail = _fetch_pdf_text(
                            str(paper.get("pdf_url") or ""),
                            session,
                            tmpdir,
                            label,
                        )
                    except Exception as exc:  # noqa: BLE001
                        status, text, detail = (
                            "missing_pdf", "", f"{type(exc).__name__}: {exc}"
                        )
                    if status == "ok":
                        download_stats["ok"] += 1
                        ingest_text(paper, text, bodies)
                    elif status == "no_text":
                        download_stats["no_text"] += 1
                        set_pdf_failure(paper, "no_text")
                    else:
                        download_stats["missing_pdf"] += 1
                        set_pdf_failure(paper, "missing_pdf")
                        if detail != "http 404":
                            non_404_failures.append(f"{label}: {detail}")
        finally:
            session.close()
    if non_404_failures:
        sample = ", ".join(non_404_failures[:3])
        print(
            f"WARN: {len(non_404_failures)} PDF download(s) failed for reasons other than "
            f"404 (first: {sample})",
            file=sys.stderr,
        )

    _recompute_taxonomy(papers)

    if args.no_translate or args.dry_run:
        pending_titles, pending_abstracts = _pending_translations(papers)
        note = (
            "dry-run" if args.dry_run else "--no-translate"
        ) + f"; pending titles {len(pending_titles)}, pending abstracts {len(pending_abstracts)}"
        title_stats = {"attempted": 0, "translated": 0, "failed": 0}
        abstract_stats = {"attempted": 0, "translated": 0, "failed": 0}
    else:
        title_stats = translate_titles(papers)
        abstract_stats = translate_abstracts(papers)
        note = ""

    new_version = compute_version(papers, bodies)
    new_canonical = canonical_papers(papers)
    new_bodies = canonical_bodies(bodies)
    old_by_id = {int(paper["id"]): paper for paper in old_papers}
    new_by_id = {int(paper["id"]): paper for paper in new_canonical}
    changed_ids = {
        paper_id for paper_id, paper in new_by_id.items()
        if old_by_id.get(paper_id) != paper
    }
    for year, shard in new_bodies.items():
        for paper_id, text in shard.items():
            if old_bodies.get(year, {}).get(paper_id) != text:
                changed_ids.add(int(paper_id))
    changes = len(changed_ids) if new_version != old_version else 0

    wrote = False
    written_meta = None
    if not args.dry_run and (new_version != old_version or args.force_write):
        written_meta = write_site_data(repo, papers, bodies)
        new_version = written_meta["version"]
        wrote = True

    print(_make_summary(
        old_papers, papers, bodies, old_version, new_version,
        changes, added, metadata_updated, title_stats, abstract_stats,
        download_stats, args, wrote, written_meta,
        sorted(entries_by_year), source_entries, note,
    ))
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)
    try:
        return run(args)
    except KeyboardInterrupt:
        print("ERROR: interrupted", file=sys.stderr)
        return 130
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        print("ERROR: update failed; data was not written", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
