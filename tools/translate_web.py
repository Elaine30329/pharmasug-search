#!/usr/bin/env python3
"""Translate English titles/abstracts to Chinese for the static site updater.

This is the network layer copied from the local ``pharmasug/translate_http.py``
script, without the SQLite/resume logic.  The updater owns the decision about
which fields need translation and when to retry them.

Google's Chrome-extension endpoint is tried first (batches of strings are
supported).  If it keeps failing, each string falls back to Volcengine's
browser-extension endpoint.
"""
from __future__ import annotations

import re
import sys
import threading
import time
from typing import Sequence

import requests

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
GOOGLE_URL = "https://clients5.google.com/translate_a/t"
VOLC_URL = "https://translate.volcengine.com/crx/translate/v1/"
_local = threading.local()


def _session() -> requests.Session:
    session = getattr(_local, "session", None)
    if session is None:
        session = requests.Session()
        session.headers.update({"User-Agent": UA})
        _local.session = session
    return session


def _google(texts: Sequence[str], sl: str, tl: str, timeout: int = 25) -> list[str]:
    params = [("client", "dict-chrome-ex"), ("sl", sl), ("tl", tl)]
    params += [("q", text) for text in texts]
    response = _session().get(GOOGLE_URL, params=params, timeout=timeout)
    response.raise_for_status()
    data = response.json()
    if (
        isinstance(data, list)
        and len(data) == len(texts)
        and all(isinstance(item, str) for item in data)
    ):
        return data
    raise ValueError(f"unexpected Google response: {str(data)[:200]}")


def _volc(text: str, sl: str, tl: str, timeout: int = 30) -> str:
    response = _session().post(
        VOLC_URL,
        json={"source_language": sl, "target_language": tl, "text": text},
        timeout=timeout,
    )
    response.raise_for_status()
    return response.json()["translation"]


def translate(texts: Sequence[str], sl: str = "en", tl: str = "zh", attempts: int = 4) -> list[str | None]:
    """Translate a batch of strings; individual failures come back as ``None``."""
    texts = [text or "" for text in texts]
    if not texts:
        return []
    last: Exception | None = None
    for attempt in range(attempts):
        try:
            return _google(texts, sl, tl)
        except Exception as exc:  # noqa: BLE001 - network/parse errors are expected
            last = exc
            time.sleep(0.8 + attempt * 1.5)
    out: list[str | None] = []
    for text in texts:
        translated = None
        for _ in range(2):
            try:
                translated = _volc(text, sl, tl)
                break
            except Exception as exc:  # noqa: BLE001
                last = exc
                time.sleep(0.8)
        out.append(translated)
    if any(item is None for item in out):
        print(f"WARN translation failures, last error: {last!r}", file=sys.stderr, flush=True)
    return out


def clean(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


TERM_FIX = [
    ("北斗系统", "BDS"),
    ("北斗", "BDS"),
    ("宏观", "宏"),
    ("域名", "域"),
    ("研究数据表格模型", "研究数据列表模型"),
    ("表格模型", "列表模型"),
    ("配置 (DS)", "处置 (DS)"),
    ("配置（DS）", "处置（DS）"),
    ("受试者配置", "受试者处置"),
]


def fix_terms(text: str) -> str:
    for old, new in TERM_FIX:
        text = text.replace(old, new)
    return text


def tidy(text: str | None) -> str:
    """Normalize a translated string before storing it."""
    if not text:
        return ""
    return fix_terms(clean(text))
