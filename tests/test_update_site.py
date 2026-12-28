#!/usr/bin/env python3
"""Offline tests for tools/update_site.py using temporary synthetic data."""
from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from html import escape
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / "tools"
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

import site_data  # noqa: E402
import update_site  # noqa: E402

try:
    import yaml  # type: ignore
except Exception:  # noqa: BLE001
    yaml = None


SECTION = "Advanced Programming"
NEW_SECTION = "Data Standards Implementation (CDISC, SEND, ADaM, SDTM)"
PAGE_2024 = "https://pharmasug.org/conferences/pharmasug-2024-us/conference-proceedings/"

EXISTING_ENTRY = {
    "section": SECTION,
    "code": "AP-001",
    "title": "Old SDTM Paper Title",
    "authors": "Old Author, Example",
}
NEW_ENTRY = {
    "section": NEW_SECTION,
    "code": "DS-900",
    "title": "A New SDTM Paper Using SAS",
    "authors": "Jane Doe, Example | John Roe, Example",
}

EXISTING_BODY = (
    "PharmaSUG 2024 paper body.\n"
    "Abstract\n"
    "This old abstract describes a study data tabulation workflow and includes "
    "enough words for the extractor to return a useful block of text that is longer "
    "than one hundred characters in total length.\n"
    "Introduction\n"
    "The rest of the paper is kept unchanged.\n"
)

NEW_BODY = (
    "New paper body.\n"
    "Abstract\n"
    "This new abstract covers SDTM study data standards and includes enough detail "
    "for the extractor to return a useful block of text that is longer than one "
    "hundred characters in total length.\n"
    "Introduction\n"
    "The rest of the new paper.\n"
)


def pdf_url(code: str) -> str:
    prefix = code.split("-")[0]
    return (
        "https://pharmasug.org/proceedings/2024/"
        f"{prefix}/PharmaSUG-2024-{code}.pdf"
    )


def render_page(entries, year: int = 2024) -> str:
    parts = ['<html><body><div id="main">']
    current_section = None
    for entry in entries:
        if entry["section"] != current_section:
            parts.append(f'<h3>{escape(entry["section"])}</h3>')
            current_section = entry["section"]
        code = entry["code"]
        prefix = code.split("-")[0]
        href = f"/proceedings/{year}/{prefix}/PharmaSUG-{year}-{code}.pdf"
        authors = escape(entry["authors"]).replace(" | ", "<br />")
        parts.append(
            f'<p><b>{escape(code)}.</b> '
            f'<a href="{href}">{escape(entry["title"])}</a><br />{authors}</p>'
        )
    parts.append("</div></body></html>")
    return "\n".join(parts)


class UpdateSiteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="pharmasug-update-test-")
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.site = root / "site"
        self.pages = root / "pages"
        self.pages.mkdir()

    # ---------------------------------------------------------------- helpers
    def make_baseline(self, generated: str = "2000-01-01T00:00:00Z"):
        abstract = site_data.extract_abstract(EXISTING_BODY)
        track, track_zh = site_data.track_for(SECTION)
        paper = {
            "id": 5,
            "year": 2024,
            "code": "AP-001",
            "section": SECTION,
            "track": track,
            "track_zh": track_zh,
            "title": EXISTING_ENTRY["title"],
            "authors": EXISTING_ENTRY["authors"],
            "pdf_url": pdf_url("AP-001"),
            "page_url": PAGE_2024,
            "abstract": abstract,
            "title_zh": "已有标题",
            "abstract_zh": "已有摘要",
            "n_chars": len(EXISTING_BODY),
            "has_text": True,
            "pdf_status": "ok",
            "tags": site_data.tags_for(EXISTING_ENTRY["title"], abstract),
        }
        site_data.write_site_data(
            self.site,
            [paper],
            {"2024": {"5": EXISTING_BODY}},
            generated=generated,
        )
        return paper

    def write_page(self, entries) -> None:
        (self.pages / "2024.html").write_text(render_page(entries), encoding="utf-8")

    def data_snapshot(self) -> dict[str, bytes]:
        data_dir = self.site / "data"
        return {
            str(path.relative_to(self.site)): path.read_bytes()
            for path in sorted(data_dir.rglob("*"))
            if path.is_file()
        }

    def run_cli(self, *args: str):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = update_site.main(list(args))
        return code, stdout.getvalue(), stderr.getvalue()

    def cli_args(self, *extra: str):
        return (
            "--repo", str(self.site),
            "--source-dir", str(self.pages),
            *extra,
        )

    # ------------------------------------------------------------------ tests
    def test_parse_page_extracts_metadata(self):
        html = render_page([EXISTING_ENTRY, NEW_ENTRY])
        entries = update_site.parse_proceedings_html(html, 2024, PAGE_2024)
        self.assertEqual([entry["code"] for entry in entries], ["AP-001", "DS-900"])

        existing, new = entries
        self.assertEqual(existing["section"], SECTION)
        self.assertEqual(existing["title"], EXISTING_ENTRY["title"])
        self.assertEqual(existing["authors"], EXISTING_ENTRY["authors"])
        self.assertEqual(existing["pdf_url"], pdf_url("AP-001"))
        self.assertEqual(existing["page_url"], PAGE_2024)

        self.assertEqual(new["section"], NEW_SECTION)
        self.assertEqual(new["title"], NEW_ENTRY["title"])
        self.assertEqual(new["authors"], NEW_ENTRY["authors"])
        self.assertEqual(new["pdf_url"], pdf_url("DS-900"))
        self.assertEqual(new["year"], 2024)

    def test_collect_source_rejects_future_page_with_other_year_pdfs(self):
        (self.pages / "2024.html").write_text(
            render_page([EXISTING_ENTRY], year=2024), encoding="utf-8"
        )
        (self.pages / "2026.html").write_text(
            render_page([EXISTING_ENTRY], year=2026), encoding="utf-8"
        )
        (self.pages / "2027.html").write_text(
            render_page([EXISTING_ENTRY], year=2023), encoding="utf-8"
        )
        with contextlib.redirect_stderr(io.StringIO()):
            entries = update_site.collect_source({2024, 2026}, self.pages)
        self.assertIn(2024, entries)
        self.assertIn(2026, entries)
        self.assertNotIn(2027, entries)

    def test_fetch_year_rejects_redirect_to_other_year(self):
        class FakeResponse:
            status_code = 200
            url = (
                "https://pharmasug.org/conferences/pharmasug-2023-us/"
                "conference-proceedings/"
            )
            content = render_page([EXISTING_ENTRY], year=2023).encode("utf-8")

            def raise_for_status(self):
                return None

        class FakeSession:
            def get(self, url, timeout=None):
                return FakeResponse()

        entries, url, error = update_site._fetch_year_online(2027, FakeSession(), 1)
        self.assertEqual(entries, [])
        self.assertIsNone(url)
        self.assertIn("redirected", error)
        self.assertIn("2023", error)

    def test_dry_run_reports_new_entry_without_writing(self):
        self.make_baseline()
        self.write_page([EXISTING_ENTRY, NEW_ENTRY])
        before = self.data_snapshot()

        code, out, err = self.run_cli(*self.cli_args("--dry-run"))
        self.assertEqual(code, 0, err)
        self.assertEqual(self.data_snapshot(), before)
        self.assertIn("added 1", out)
        self.assertIn("changes: 1", out)
        self.assertIn("wrote: no (dry-run)", out)
        self.assertIn("pdf download: skipped (dry-run)", out)
        self.assertIn("translations: skipped (dry-run", out)

    def test_add_new_entry_gets_next_id_and_is_idempotent(self):
        self.make_baseline()
        self.write_page([EXISTING_ENTRY, NEW_ENTRY])
        before_version = json.loads(
            (self.site / "data" / "version.json").read_text(encoding="utf-8")
        )["version"]

        code, out, err = self.run_cli(*self.cli_args("--no-download", "--no-translate"))
        self.assertEqual(code, 0, err)
        self.assertIn("papers: 1 -> 2 (added 1)", out)
        self.assertIn("changes: 1", out)
        self.assertIn("wrote: yes", out)

        meta, bodies = site_data.load_site_data(self.site)
        self.assertEqual(meta["stats"]["total"], 2)
        self.assertNotEqual(meta["version"], before_version)
        by_key = {(paper["year"], paper["code"]): paper for paper in meta["papers"]}
        old = by_key[(2024, "AP-001")]
        new = by_key[(2024, "DS-900")]

        self.assertEqual(old["id"], 5)
        self.assertEqual(old["title_zh"], "已有标题")
        self.assertEqual(old["abstract_zh"], "已有摘要")
        self.assertTrue(old["has_text"])
        self.assertEqual(bodies["2024"]["5"], EXISTING_BODY)

        self.assertEqual(new["id"], 6)
        self.assertEqual(new["section"], NEW_SECTION)
        self.assertEqual(new["title"], NEW_ENTRY["title"])
        self.assertEqual(new["authors"], NEW_ENTRY["authors"])
        self.assertEqual(new["pdf_url"], pdf_url("DS-900"))
        self.assertEqual(new["page_url"], PAGE_2024)
        self.assertEqual(new["abstract"], "")
        self.assertEqual(new["title_zh"], "")
        self.assertEqual(new["abstract_zh"], "")
        self.assertEqual(new["n_chars"], 0)
        self.assertFalse(new["has_text"])
        self.assertEqual(new["pdf_status"], "missing_pdf")
        expected_track, expected_track_zh = site_data.track_for(NEW_SECTION)
        self.assertEqual(new["track"], expected_track)
        self.assertEqual(new["track_zh"], expected_track_zh)
        self.assertEqual(new["tags"], site_data.tags_for(NEW_ENTRY["title"], ""))
        self.assertIn("sdtm", new["tags"])
        self.assertIn("sas", new["tags"])
        self.assertNotIn("6", bodies.get("2024", {}))

        snapshot = self.data_snapshot()
        code2, out2, err2 = self.run_cli(*self.cli_args("--no-download", "--no-translate"))
        self.assertEqual(code2, 0, err2)
        self.assertIn("changes: 0", out2)
        self.assertIn("wrote: no", out2)
        self.assertEqual(self.data_snapshot(), snapshot)
        meta2, _bodies2 = site_data.load_site_data(self.site)
        self.assertEqual(meta2["version"], meta["version"])
        self.assertEqual(sorted(paper["id"] for paper in meta2["papers"]), [5, 6])

    def test_force_write_rewrites_and_roundtrips(self):
        self.make_baseline(generated="2000-01-01T00:00:00Z")
        self.write_page([EXISTING_ENTRY])
        before = json.loads(
            (self.site / "data" / "version.json").read_text(encoding="utf-8")
        )

        code, out, err = self.run_cli(
            *self.cli_args("--force-write", "--no-download", "--no-translate")
        )
        self.assertEqual(code, 0, err)
        self.assertIn("changes: 0", out)
        self.assertIn("wrote: yes", out)

        meta, bodies = site_data.load_site_data(self.site)
        self.assertEqual(meta["stats"]["total"], 1)
        self.assertEqual(meta["version"], before["version"])
        self.assertEqual(bodies["2024"]["5"], EXISTING_BODY)
        after = json.loads(
            (self.site / "data" / "version.json").read_text(encoding="utf-8")
        )
        self.assertEqual(after["version"], before["version"])
        self.assertNotEqual(after["generated"], before["generated"])

    def test_title_change_clears_title_translation_only(self):
        self.make_baseline()
        changed_entry = dict(EXISTING_ENTRY, title="New SDTM Paper Title")
        self.write_page([changed_entry])

        code, out, err = self.run_cli(*self.cli_args("--no-download", "--no-translate"))
        self.assertEqual(code, 0, err)
        self.assertIn("metadata updated: 1", out)

        meta, bodies = site_data.load_site_data(self.site)
        paper = meta["papers"][0]
        self.assertEqual(paper["id"], 5)
        self.assertEqual(paper["title"], "New SDTM Paper Title")
        self.assertEqual(paper["title_zh"], "")
        self.assertEqual(paper["abstract_zh"], "已有摘要")
        self.assertEqual(
            paper["abstract"],
            site_data.extract_abstract(EXISTING_BODY),
        )
        self.assertTrue(paper["has_text"])
        self.assertEqual(bodies["2024"]["5"], EXISTING_BODY)

    def test_ingest_text_updates_fields_and_clears_stale_abstract_zh(self):
        paper = {
            "id": 5,
            "year": 2024,
            "title": "Some title",
            "title_zh": "保留标题",
            "abstract": "old abstract",
            "abstract_zh": "旧摘要",
            "n_chars": 0,
            "has_text": False,
            "pdf_status": "missing_pdf",
        }
        bodies: dict[str, dict[str, str]] = {}

        changed = update_site.ingest_text(paper, NEW_BODY, bodies)
        self.assertTrue(changed)
        self.assertEqual(bodies["2024"]["5"], NEW_BODY)
        self.assertTrue(paper["has_text"])
        self.assertEqual(paper["pdf_status"], "ok")
        self.assertEqual(paper["n_chars"], len(NEW_BODY))
        self.assertEqual(paper["abstract"], site_data.extract_abstract(NEW_BODY))
        self.assertEqual(paper["abstract_zh"], "")
        self.assertEqual(paper["title_zh"], "保留标题")

        self.assertFalse(update_site.ingest_text(paper, NEW_BODY, bodies))

    def test_missing_source_fails_without_writing(self):
        self.make_baseline()
        before = self.data_snapshot()
        code, _out, err = self.run_cli(*self.cli_args("--no-download", "--no-translate"))
        self.assertEqual(code, 2)
        self.assertEqual(self.data_snapshot(), before)
        self.assertIn("source fetch/parse failed", err)

    def test_download_runs_only_for_papers_without_text(self):
        self.make_baseline()
        self.write_page([EXISTING_ENTRY, NEW_ENTRY])
        with mock.patch.object(
            update_site.shutil, "which", return_value="/usr/bin/pdftotext"
        ) as which_mock, mock.patch.object(
            update_site,
            "_fetch_pdf_text",
            return_value=("ok", NEW_BODY, ""),
        ) as fetch_mock:
            code, _out, err = self.run_cli(*self.cli_args("--no-translate"))
        self.assertEqual(code, 0, err)
        which_mock.assert_called()
        fetch_mock.assert_called_once()
        args = fetch_mock.call_args[0]
        self.assertEqual(args[0], pdf_url("DS-900"))
        self.assertEqual(args[3], "2024-DS-900")

        meta, bodies = site_data.load_site_data(self.site)
        new = next(paper for paper in meta["papers"] if paper["code"] == "DS-900")
        self.assertEqual(new["id"], 6)
        self.assertTrue(new["has_text"])
        self.assertEqual(new["pdf_status"], "ok")
        self.assertEqual(new["n_chars"], len(NEW_BODY))
        self.assertEqual(new["abstract"], site_data.extract_abstract(NEW_BODY))
        self.assertEqual(new["abstract_zh"], "")
        self.assertEqual(bodies["2024"]["5"], EXISTING_BODY)
        self.assertEqual(bodies["2024"]["6"], NEW_BODY)

    def test_translation_helpers_batch_success_and_failure(self):
        papers = [
            {
                "id": 1, "title": "Title One", "title_zh": "",
                "abstract": "Abstract one", "abstract_zh": "",
            },
            {
                "id": 2, "title": "Title Two", "title_zh": "",
                "abstract": "Abstract two", "abstract_zh": "",
            },
            {
                "id": 3, "title": "Existing Title", "title_zh": "已有标题",
                "abstract": "Has abstract", "abstract_zh": "已有摘要",
            },
        ]
        with mock.patch.object(
            update_site.translate_web,
            "translate",
            return_value=["标题一", "标题二"],
        ) as translate_mock:
            stats = update_site.translate_titles(papers, batch=20, workers=2)
        self.assertEqual(stats, {"attempted": 2, "translated": 2, "failed": 0})
        self.assertEqual(papers[0]["title_zh"], "标题一")
        self.assertEqual(papers[1]["title_zh"], "标题二")
        self.assertEqual(papers[2]["title_zh"], "已有标题")
        self.assertEqual(translate_mock.call_count, 1)

        failing = [
            {"id": 4, "title": "Title Four", "title_zh": "", "abstract": "", "abstract_zh": ""},
            {"id": 5, "title": "Title Five", "title_zh": "", "abstract": "", "abstract_zh": ""},
        ]
        with mock.patch.object(
            update_site.translate_web,
            "translate",
            return_value=[None, "标题五"],
        ):
            stats = update_site.translate_titles(failing, batch=20, workers=1)
        self.assertEqual(stats, {"attempted": 2, "translated": 1, "failed": 1})
        self.assertEqual(failing[0]["title_zh"], "")
        self.assertEqual(failing[1]["title_zh"], "标题五")

        # The previous batch wrote the second translation.  Reset both so the
        # network-failure case exercises the same two pending items.
        failing[0]["title_zh"] = ""
        failing[1]["title_zh"] = ""
        with mock.patch.object(
            update_site.translate_web,
            "translate",
            side_effect=RuntimeError("network down"),
        ), contextlib.redirect_stderr(io.StringIO()):
            stats = update_site.translate_titles(failing, batch=20, workers=1)
        self.assertEqual(stats["translated"], 0)
        self.assertEqual(stats["failed"], 2)
        self.assertEqual(failing[0]["title_zh"], "")

        abstract_papers = [
            {
                "id": 10, "title": "Title", "title_zh": "标题",
                "abstract": "Abstract ten", "abstract_zh": "",
            },
            {
                "id": 11, "title": "Title", "title_zh": "标题",
                "abstract": "Abstract eleven", "abstract_zh": "已有摘要",
            },
        ]
        with mock.patch.object(
            update_site.translate_web,
            "translate",
            return_value=["摘要十"],
        ) as translate_mock:
            stats = update_site.translate_abstracts(abstract_papers, workers=2)
        self.assertEqual(stats, {"attempted": 1, "translated": 1, "failed": 0})
        self.assertEqual(abstract_papers[0]["abstract_zh"], "摘要十")
        self.assertEqual(abstract_papers[1]["abstract_zh"], "已有摘要")
        self.assertEqual(translate_mock.call_count, 1)

    @unittest.skipUnless(yaml is not None, "PyYAML is not installed")
    def test_workflow_yaml_semantics(self):
        workflow = yaml.safe_load(
            (ROOT / ".github" / "workflows" / "update.yml").read_text(encoding="utf-8")
        )
        self.assertIn("on", workflow)
        triggers = workflow["on"]
        self.assertEqual(triggers["schedule"][0]["cron"], "0 3 * * 1")
        force_input = triggers["workflow_dispatch"]["inputs"]["force"]
        self.assertEqual(force_input["type"], "boolean")
        self.assertEqual(triggers["issues"]["types"], ["opened"])

        self.assertEqual(
            workflow["permissions"],
            {"contents": "write", "pages": "write", "issues": "write"},
        )
        self.assertIn("concurrency", workflow)

        job = workflow["jobs"]["update"]
        condition = job["if"]
        self.assertIn("github.event.issue.title == '[UPDATE] 手动更新数据'", condition)
        self.assertIn("github.event.issue.user.login == github.repository_owner", condition)
        scripts = "\n".join(str(step.get("run", "")) for step in job["steps"])
        self.assertIn("tools/update_site.py", scripts)
        self.assertIn("--force-write", scripts)
        self.assertIn("repos/${GITHUB_REPOSITORY}/pages/builds", scripts)
        self.assertIn("gh issue comment", scripts)
        self.assertIn("gh issue close", scripts)
        self.assertIn("git status --porcelain -- data/", scripts)


if __name__ == "__main__":
    unittest.main()
