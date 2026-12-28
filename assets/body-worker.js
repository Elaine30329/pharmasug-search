importScripts('fflate.umd.js', 'data-cache.js');

(function () {
  'use strict';

  let currentJob = null;

  self.onmessage = function (ev) {
    const msg = ev.data || {};
    if (msg.type === 'cancel') {
      if (currentJob && currentJob.jobId === msg.jobId) currentJob.cancelled = true;
      return;
    }
    if (msg.type !== 'scan') return;
    currentJob = { jobId: msg.jobId, cancelled: false };
    scan(msg).catch(function (err) {
      self.postMessage({
        type: 'error',
        jobId: msg.jobId,
        message: err && err.message ? err.message : String(err)
      });
    });
  };

  function countBodyMatches(body, patterns) {
    const low = String(body || '').toLowerCase();
    const counts = new Array(patterns.length).fill(0);
    let any = 0;
    for (let i = 0; i < patterns.length; i++) {
      const re = patterns[i];
      re.lastIndex = 0;
      let c = 0;
      let m;
      while ((m = re.exec(low)) !== null) {
        c++;
        if (c >= 50) break;
        if (m[0].length === 0) re.lastIndex++;
      }
      counts[i] = c;
      any += c;
    }
    return any ? counts : null;
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function stemOf(t) {
    if (t.length <= 2) return t;
    return t.slice(0, Math.max(3, Math.min(t.length, 6)));
  }

  function termRegexSource(t) {
    if (/^\d+(?:\.\d+)+$/.test(t)) return '\\bv?' + escapeRegex(t) + '(?![0-9])';
    if (!/^[A-Za-z0-9_]+$/.test(t)) return escapeRegex(t);
    if (t.length <= 2) return '\\b' + escapeRegex(t) + '\\b';
    return '\\b' + escapeRegex(stemOf(t)) + '\\w*';
  }

  function makeSnippet(text, terms, width) {
    if (!text) return '';
    let pos = -1;
    (terms || []).forEach(function (t) {
      const re = new RegExp(termRegexSource(t), 'i');
      const m = re.exec(text);
      if (m && (pos === -1 || m.index < pos)) pos = m.index;
    });
    if (pos === -1) pos = 0;
    const start = Math.max(0, pos - Math.floor(width * 0.35));
    const end = Math.min(text.length, pos + width);
    let s = String(text).slice(start, end).replace(/\s+/g, ' ').trim();
    if (start > 0) s = '…' + s;
    if (end < text.length) s += '…';
    return s;
  }

  async function scan(msg) {
    const jobId = msg.jobId;
    const years = Array.isArray(msg.years) ? msg.years : [];
    const terms = Array.isArray(msg.terms) ? msg.terms : [];
    const weights = Array.isArray(msg.weights) ? msg.weights : [];
    const versions = msg.versions || {};
    const allowed = Array.isArray(msg.allowedIds)
      ? new Set(msg.allowedIds.map(Number))
      : null;
    const patterns = (msg.patternSources || []).map(function (src) {
      return new RegExp(src, 'gi');
    });
    let scanned = 0;
    let bodyHits = 0;

    for (let i = 0; i < years.length; i++) {
      if (!currentJob || currentJob.jobId !== jobId || currentJob.cancelled) return;
      const year = String(years[i]);
      let shard;
      try {
        shard = await self.PharmaDataCache.getBodyYear(year, versions[year] || '', msg.bodyBase);
      } catch (err) {
        self.postMessage({
          type: 'error',
          jobId: jobId,
          year: year,
          message: err && err.message ? err.message : String(err)
        });
        return;
      }
      if (!currentJob || currentJob.jobId !== jobId || currentJob.cancelled) return;
      const hits = [];
      Object.keys(shard || {}).forEach(function (id) {
        if (allowed && !allowed.has(Number(id))) return;
        const body = shard[id];
        const counts = countBodyMatches(body, patterns);
        if (!counts) return;
        let bonus = 0;
        for (let j = 0; j < counts.length; j++) {
          if (counts[j]) {
            bonus += 0.2 * (weights[j] || 0) * (1 + Math.log1p(counts[j]));
          }
        }
        if (bonus <= 0) return;
        hits.push({ id: Number(id), bonus: bonus, snippet: makeSnippet(body, terms, 320) });
        bodyHits++;
      });
      scanned = i + 1;
      self.postMessage({
        type: 'partial',
        jobId: jobId,
        year: Number(year),
        scanned: scanned,
        total: years.length,
        bodyHits: bodyHits,
        hits: hits
      });
    }
    self.postMessage({ type: 'done', jobId: jobId, scanned: years.length, total: years.length, bodyHits: bodyHits });
  }
})();
