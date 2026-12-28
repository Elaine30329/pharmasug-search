(function () {
  'use strict';

  const STOP = new Set(`a an the and or of to in on for with by from is are was were be been being how do does did doing
what which who whom whose when where why can could should would will shall may might must i you we they it its
this that these those as at about into than then there their our your my me his her them not no if but so such
use using used vs via etc paper papers please`.split(/\s+/));

  const ZH_QUESTION = ['怎么做', '怎么', '如何', '怎样', '什么', '方法', '教程', '示例', '例子',
    '请问', '一下', '能不能', '可以', '有哪些', '哪些', '关于', '介绍', '资料',
    '论文', '文章', '我想', '想要', '谢谢', '帮忙', '帮我', '用法', '使用'];

  const state = {
    data: null,
    papers: [],
    byId: new Map(),
    stats: {},
    years: [],
    bodyCache: new Map(),
    bodyLoading: new Map(),
    translations: new Map(),
    searchToken: 0,
    paperToken: 0
  };

  const el = {};

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    el.form = document.getElementById('searchForm');
    el.q = document.getElementById('q');
    el.year = document.getElementById('year');
    el.deep = document.getElementById('deep');
    el.status = document.getElementById('status');
    el.searchNote = document.getElementById('searchNote');
    el.progress = document.getElementById('progress');
    el.results = document.getElementById('results');
    el.home = document.getElementById('home');
    el.statsLine = document.getElementById('statsLine');

    el.form.addEventListener('submit', onSubmit);
    el.year.addEventListener('change', function () {
      if (el.q.value.trim()) return;
      const y = el.year.value;
      navigate(y ? buildUrl({ year: y }) : './');
    });
    document.addEventListener('click', onInternalClick);
    el.results.addEventListener('click', onCardClick);
    window.addEventListener('popstate', route);

    el.status.textContent = '正在加载论文索引（约 3 MB）…';
    loadPapers()
      .then(function (data) {
        state.data = data;
        state.papers = data.papers || [];
        state.stats = data.stats || {};
        state.years = (data.stats && data.stats.years) || [];
        state.papers.forEach(function (p) { state.byId.set(Number(p.id), p); });
        fillYears();
        fillStats();
        el.status.textContent = '';
        route();
      })
      .catch(function (err) {
        el.status.textContent = '';
        el.results.innerHTML = '<div class="fatal">加载失败：' + escapeHtml(err && err.message ? err.message : String(err)) + '<br>请刷新页面重试。</div>';
      });
  }

  function fillYears() {
    const opts = ['<option value="">全部年份</option>'];
    state.years.slice().sort(function (a, b) { return b - a; }).forEach(function (y) {
      opts.push('<option value="' + y + '">' + y + '</option>');
    });
    el.year.innerHTML = opts.join('');
  }

  function fillStats() {
    const s = state.stats;
    const y0 = state.years.length ? state.years[0] : '';
    const y1 = state.years.length ? state.years[state.years.length - 1] : '';
    let txt = y0 + '–' + y1 + ' 美国年会 · ' + formatInt(s.total) + ' 篇 · 中文标题 ' +
      formatInt(s.title_zh) + ' · 中文摘要 ' + formatInt(s.abstract_zh);
    if (s.missing_pdf) txt += ' · 官网 PDF 404 ' + formatInt(s.missing_pdf) + ' 篇';
    if (s.no_text) txt += ' · 无文本 ' + formatInt(s.no_text) + ' 篇';
    el.statsLine.textContent = txt;
  }

  function onSubmit(ev) {
    ev.preventDefault();
    const q = el.q.value.trim();
    if (!q) {
      const year = el.year.value;
      if (year) {
        const href = buildUrl({ year: year });
        if (href !== location.search) history.pushState({}, '', href);
        runBrowse(year);
      } else {
        navigate('./');
      }
      return;
    }
    const year = el.year.value;
    const deep = el.deep.checked;
    const href = buildUrl({ q: q, year: year, deep: deep });
    if (href !== location.search) history.pushState({}, '', href);
    runSearch(q, year, deep);
  }

  function route() {
    const params = new URLSearchParams(location.search);
    const paperId = params.get('paper');
    const q = (params.get('q') || '').trim();
    const year = params.get('year') || '';
    const deep = params.get('deep') === '1';
    el.q.value = q;
    el.year.value = year && state.years.some(function (y) { return String(y) === String(year); }) ? year : '';
    el.deep.checked = deep;
    if (paperId) {
      const paper = state.byId.get(Number(paperId));
      if (paper) {
        showPaper(paper, q, year, deep);
      } else {
        showNotFound();
      }
      return;
    }
    if (q) {
      runSearch(q, year, deep);
    } else if (year) {
      runBrowse(year);
    } else {
      showHome();
    }
  }

  function buildUrl(params) {
    const sp = new URLSearchParams();
    if (params.paper) sp.set('paper', params.paper);
    if (params.q) sp.set('q', params.q);
    if (params.year) sp.set('year', params.year);
    if (params.deep) sp.set('deep', '1');
    const s = sp.toString();
    return s ? '?' + s : './';
  }

  function navigate(href) {
    history.pushState({}, '', href);
    route();
  }

  function onInternalClick(ev) {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = ev.target.closest('a[data-internal]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || /^(https?:)?\/\//i.test(href) || href.charAt(0) === '#') return;
    ev.preventDefault();
    navigate(href);
  }

  function onCardClick(ev) {
    if (ev.target.closest('a,summary,button,select,input,label')) return;
    if (String(window.getSelection()).trim()) return;
    const card = ev.target.closest('article[data-href]');
    if (!card) return;
    navigate(card.dataset.href);
  }

  function showHome() {
    state.searchToken++;
    state.paperToken++;
    el.home.hidden = false;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '';
    document.title = 'PharmaSUG 中文检索';
    window.scrollTo(0, 0);
  }

  async function runSearch(q, year, deep) {
    const token = ++state.searchToken;
    state.paperToken++;
    el.home.hidden = true;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '正在检索…';
    document.title = q + ' · PharmaSUG 检索';
    window.scrollTo(0, 0);

    const chinese = hasChinese(q);
    let en = q;
    let translated = null;
    if (chinese) {
      el.status.textContent = '正在把中文问题翻成英文…';
      translated = await translateQuery(q);
      if (token !== state.searchToken) return;
      if (translated) {
        en = translated;
      } else {
        el.status.textContent = '翻译暂时不可用，改用中文关键词检索…';
      }
    }

    const terms = tokenize(en);
    const zhTerms = chinese ? zhKeywords(q) : [];
    if (!terms.length && !zhTerms.length) {
      el.status.textContent = '';
      renderEmpty(q, terms, zhTerms);
      return;
    }

    const patterns = buildPatterns(terms);
    const scoring = computeScoring(terms, patterns);
    const inScope = year ? state.papers.filter(function (p) { return String(p.year) === String(year); }) : state.papers;
    const results = inScope.map(function (p) {
      const r = { paper: p, score: 0, bodyTf: null };
      r.score = scoreMetadata(r, terms, zhTerms, patterns, scoring);
      return r;
    });

    const metadataHits = results.reduce(function (n, r) { return n + (r.score > 0 ? 1 : 0); }, 0);
    let deepRan = !!(deep && terms.length);
    let autoDeep = false;
    if (!deepRan && metadataHits === 0 && terms.length) {
      deepRan = true;
      autoDeep = true;
    }
    let deepBodyHits = 0;
    let deepError = null;
    let deepScanned = 0;
    if (deepRan) {
      const scanYears = year ? [String(year)] : state.years.slice();
      const resultById = new Map(results.map(function (r) { return [Number(r.paper.id), r]; }));
      const batchSize = 4;
      el.status.textContent = autoDeep
        ? '标题/摘要没有结果，正在自动加载全文再搜（首次约 22 MB）…'
        : '全文深搜：正在加载正文分片…';
      try {
        for (let i = 0; i < scanYears.length; i += batchSize) {
          if (token !== state.searchToken) return;
          const batch = scanYears.slice(i, i + batchSize);
          await Promise.all(batch.map(function (y) { return ensureBodyYear(y); }));
          if (token !== state.searchToken) return;
          for (const y of batch) {
            const shard = state.bodyCache.get(String(y));
            if (!shard) continue;
            for (const entry of Object.entries(shard)) {
              const r = resultById.get(Number(entry[0]));
              if (!r) continue;
              const tf = countBodyMatches(entry[1], patterns);
              if (!tf) continue;
              r.bodyTf = tf;
              deepBodyHits++;
              let bonus = 0;
              for (let j = 0; j < terms.length; j++) {
                const c = tf[j] || 0;
                if (c) bonus += 0.2 * scoring.weights[terms[j]] * (1 + Math.log1p(c));
              }
              r.score += bonus;
            }
            deepScanned++;
          }
          el.progress.textContent = '全文深搜：已扫描 ' + deepScanned + '/' + scanYears.length +
            ' 个年份（正文命中 ' + deepBodyHits + ' 篇）…';
        }
      } catch (err) {
        deepError = err;
      }
      if (token !== state.searchToken) return;
    }

    const ranked = results.filter(function (r) { return r.score > 0; })
      .sort(function (a, b) { return b.score - a.score; });
    if (!ranked.length) {
      el.status.textContent = '';
      renderEmpty(q, terms, zhTerms);
      return;
    }

    const top = ranked.slice(0, 40);
    if (deep) {
      for (const r of top) {
        if (!r.bodyTf) continue;
        const shard = state.bodyCache.get(String(r.paper.year));
        const body = shard && shard[String(r.paper.id)];
        if (body) r.bodySnippet = makeSnippet(body, terms, zhTerms, 320);
      }
    }

    el.status.textContent = '';
    renderResults(top, ranked.length, {
      q: q, en: en, translated: translated, chinese: chinese, terms: terms, zhTerms: zhTerms,
      year: year, deep: deep, deepRan: deepRan, autoDeep: autoDeep,
      deepBodyHits: deepBodyHits, deepError: deepError
    });
  }

  function runBrowse(year) {
    state.searchToken++;
    state.paperToken++;
    el.home.hidden = true;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '';
    document.title = year + ' 年 · PharmaSUG 检索';
    window.scrollTo(0, 0);

    const papers = state.papers
      .filter(function (p) { return String(p.year) === String(year); })
      .sort(function (a, b) {
        return String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true });
      });
    if (!papers.length) {
      el.results.innerHTML = '<div class="empty">' + escapeHtml(year) + ' 年没有论文。</div>';
      return;
    }
    const ctx = {
      q: '', en: '', translated: null, chinese: false, terms: [], zhTerms: [],
      year: year, deep: false, deepRan: false, autoDeep: false, deepBodyHits: 0, deepError: null
    };
    const head = '<div class="result-head">' + escapeHtml(year) + ' 年 · 共 ' +
      formatInt(papers.length) + ' 篇（按编号）</div>';
    el.results.innerHTML = head + papers.map(function (p) {
      return cardHtml({ paper: p, score: 0, bodyTf: null }, ctx);
    }).join('');
  }

  function renderResults(top, total, ctx) {
    const notes = [];
    if (ctx.chinese && ctx.translated) {
      notes.push('中文问题已译为：<i>' + escapeHtml(ctx.en) + '</i> → 检索词 ' +
        escapeHtml(ctx.terms.join(', ') || '（无英文词）'));
    } else if (ctx.chinese) {
      notes.push('翻译接口暂时不可用，已直接用中文关键词检索。');
    }
    if (ctx.zhTerms.length) {
      notes.push('同时匹配中文标题/摘要：' + escapeHtml(ctx.zhTerms.join('、')));
    }
    if (ctx.deep || ctx.autoDeep) {
      if (!ctx.deepRan) {
        notes.push('没有英文检索词，未执行全文深搜；本次按中文标题/摘要匹配。');
      } else if (ctx.deepError) {
        notes.push('<span class="error">全文加载失败：' + escapeHtml(ctx.deepError.message || String(ctx.deepError)) +
          '；以下仍按标题/摘要排序。</span>');
      } else {
        const scope = ctx.year ? ' ' + ctx.year + ' 年' : '全部年份';
        const lead = ctx.autoDeep
          ? '标题/摘要没有结果，已自动搜索全文' + (ctx.year ? '（' + ctx.year + ' 年）' : '')
          : '全文深搜已扫描' + scope;
        notes.push(lead + '，正文命中 ' + formatInt(ctx.deepBodyHits) + ' 篇。');
      }
    }
    el.searchNote.innerHTML = notes.length ? '<div class="translate">' + notes.join('<br>') + '</div>' : '';
    el.progress.textContent = '';
    const head = '<div class="result-head">“' + escapeHtml(ctx.q) + '” 显示前 ' + top.length +
      ' 篇（共 ' + formatInt(total) + ' 篇候选，按相关度）</div>';
    el.results.innerHTML = head + top.map(function (r) { return cardHtml(r, ctx); }).join('');
  }

  function cardHtml(r, ctx) {
    const p = r.paper;
    const detailHref = buildUrl({ paper: p.id, q: ctx.q, year: ctx.year, deep: ctx.deep });
    const detail = escapeHtml(detailHref);
    const title = p.title_zh || p.title;
    const hlTerms = ctx.terms.concat(ctx.zhTerms);
    const orig = p.title_zh
      ? '<div class="orig">' + highlight(p.title, ctx.terms) + '</div>'
      : '';
    const abstractEn = cleanSpace(p.abstract || '');
    const abstractZh = cleanSpace(p.abstract_zh || '');
    let absHtml = '';
    if (abstractZh) {
      absHtml += '<p class="zhabs">' + highlight(abstractZh.slice(0, 1400), hlTerms) +
        (abstractZh.length > 1400 ? '…' : '') + '</p>';
      if (abstractEn) {
        absHtml += '<details class="enabsbox"><summary>英文摘要</summary><p class="enabs">' +
          highlight(abstractEn.slice(0, 1800), ctx.terms) +
          (abstractEn.length > 1800 ? '…' : '') + '</p></details>';
      }
    } else if (abstractEn) {
      absHtml = '<p class="enabs">' + highlight(abstractEn.slice(0, 1400), ctx.terms) +
        (abstractEn.length > 1400 ? '…' : '') + '</p>';
    }

    let snippet = '';
    let kind = '';
    if (r.bodySnippet) {
      snippet = r.bodySnippet;
      kind = '正文命中';
    } else {
      const useZh = abstractZh && ctx.zhTerms.some(function (z) { return abstractZh.indexOf(z) !== -1; });
      const base = useZh ? abstractZh : (abstractEn || abstractZh);
      snippet = makeSnippet(base, ctx.terms, ctx.zhTerms, 300);
      kind = '摘要';
    }
    return '<article data-href="' + detail + '">' +
      '<h2><a class="titlelink" data-internal href="' + detail + '">' + highlight(title, hlTerms) + '</a></h2>' +
      orig +
      '<div class="meta">' + escapeHtml(String(p.year)) + ' · ' + escapeHtml(p.section || '') +
      ' · ' + escapeHtml(p.code || '') + '</div>' +
      '<div class="authors">' + escapeHtml(p.authors || '') + '</div>' +
      absHtml +
      '<div class="snippet">' + (kind ? '<span class="tag">' + kind + '</span>' : '') + highlight(snippet, hlTerms) + '</div>' +
      '<div class="links">' +
      '<a class="readlink" data-internal href="' + detail + '">阅读全文 →</a>' +
      '<a href="' + escapeHtml(p.pdf_url || '#') + '" target="_blank" rel="noopener">原文 PDF</a>' +
      '<a href="' + escapeHtml(p.page_url || '#') + '" target="_blank" rel="noopener">会议目录</a>' +
      '</div></article>';
  }

  async function showPaper(paper, q, year, deep) {
    const token = ++state.paperToken;
    state.searchToken++;
    el.home.hidden = true;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '';
    document.title = (paper.title_zh || paper.title) + ' · PharmaSUG';
    window.scrollTo(0, 0);

    const cached = q ? state.translations.get(q) : null;
    const terms = tokenize(cached || q || '');
    const zhTerms = hasChinese(q) ? zhKeywords(q) : [];
    const hlTerms = terms.concat(zhTerms);
    const backHref = (q || year) ? buildUrl({ q: q, year: year, deep: deep }) : './';
    const title = paper.title_zh || paper.title;
    const orig = paper.title_zh ? '<div class="orig">' + highlight(paper.title, terms) + '</div>' : '';
    const abstractZh = cleanSpace(paper.abstract_zh || '');
    const abstractEn = cleanSpace(paper.abstract || '');
    const absHtml = [];
    if (abstractZh) {
      absHtml.push('<div class="detail-abs"><h3>中文摘要</h3><p class="zhabs">' + highlight(abstractZh, hlTerms) + '</p></div>');
    }
    if (abstractEn) {
      absHtml.push('<details class="enabsbox"' + (abstractZh ? '' : ' open') + '><summary>英文摘要</summary>' +
        '<p class="enabs">' + highlight(abstractEn, terms) + '</p></details>');
    }

    el.results.innerHTML = '<article class="paper">' +
      '<a class="backlink" data-internal href="' + escapeHtml(backHref) + '">← 返回' + ((q || year) ? '结果' : '首页') + '</a>' +
      '<h1>' + highlight(title, hlTerms) + '</h1>' + orig +
      '<div class="meta">' + escapeHtml(String(paper.year)) + ' · ' + escapeHtml(paper.section || '') +
      ' · ' + escapeHtml(paper.code || '') + '</div>' +
      '<div class="authors">' + escapeHtml(paper.authors || '') + '</div>' +
      absHtml.join('') +
      '<div id="fulltextBox"><div class="loading">正在加载 ' + paper.year + ' 年全文…</div></div>' +
      '<div class="links">' +
      '<a href="' + escapeHtml(paper.pdf_url || '#') + '" target="_blank" rel="noopener">原文 PDF</a>' +
      '<a href="' + escapeHtml(paper.page_url || '#') + '" target="_blank" rel="noopener">会议目录</a>' +
      '</div></article>';

    const box = document.getElementById('fulltextBox');
    try {
      const shard = await ensureBodyYear(paper.year);
      if (token !== state.paperToken) return;
      const body = shard[String(paper.id)] || '';
      if (!body.trim()) {
        box.innerHTML = '<p class="muted">这篇论文没有可用的全文文本，可直接打开原文 PDF。</p>';
        return;
      }
      box.innerHTML =
        '<div class="zh-panel" id="zhPanel">' +
        '<div class="zh-head"><strong>中文翻译</strong> <span class="muted">按需生成，不会提前翻译所有论文；译文缓存在本浏览器。</span></div>' +
        '<div class="zh-toolbar">' +
        '<button type="button" id="zhBtn" disabled>翻译全文（按需）</button>' +
        '<button type="button" id="zhCancel" class="zh-cancel" hidden>取消</button>' +
        '<span id="zhStatus" class="muted">正在检查本机缓存…</span>' +
        '</div>' +
        '<div id="zhOut" hidden>' +
        '<div class="zh-note">机器翻译，仅供参考。已翻译 <span id="zhDone">0</span>/<span id="zhTotal">0</span> 段。</div>' +
        '<pre class="fulltext zhfull" id="zhText"></pre>' +
        '</div>' +
        '</div>' +
        '<details class="fullbox" open><summary>英文全文（' + formatInt(body.length) +
        ' 字符）</summary><pre class="fulltext">' + highlight(body, terms) + '</pre></details>';
      setupFullTranslation(box, paper, body, token);
    } catch (err) {
      if (token !== state.paperToken) return;
      box.innerHTML = '<p class="error">全文加载失败：' + escapeHtml(err && err.message ? err.message : String(err)) +
        '</p><button type="button" id="retryBody">重试</button>';
      const btn = document.getElementById('retryBody');
      if (btn) btn.addEventListener('click', function () { showPaper(paper, q, year, deep); });
    }
  }

  function renderEmpty(q, terms, zhTerms) {
    el.progress.textContent = '';
    const tips = [];
    if (terms.length) tips.push('英文检索词：' + escapeHtml(terms.join(', ')));
    if (zhTerms.length) tips.push('中文关键词：' + escapeHtml(zhTerms.join('、')));
    el.results.innerHTML = '<div class="empty">没有找到结果。' +
      (tips.length ? '<br>' + tips.join('<br>') : '') +
      '<br>试试更短的关键词、换个英文术语，或勾选“全文深搜”。</div>';
    document.title = q + ' · PharmaSUG 检索';
  }

  function showNotFound() {
    el.home.hidden = true;
    el.results.innerHTML = '<div class="empty">没有找到这篇论文。可以返回首页重新检索。</div>';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '';
    document.title = '未找到论文 · PharmaSUG';
  }

  async function loadPapers() {
    return fetchGz('data/papers.json.gz');
  }

  async function fetchGz(path) {
    const res = await fetch(path, { cache: 'default' });
    if (!res.ok) throw new Error('加载失败：' + path + '（HTTP ' + res.status + '）');
    const buf = await res.arrayBuffer();
    const u8 = new Uint8Array(buf);
    let bytes = u8;
    if (u8.length > 1 && u8[0] === 0x1f && u8[1] === 0x8b) {
      if (typeof fflate === 'undefined') throw new Error('解压库未加载');
      bytes = fflate.gunzipSync(u8);
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    return JSON.parse(text);
  }

  function ensureBodyYear(year) {
    const key = String(year);
    if (state.bodyCache.has(key)) return Promise.resolve(state.bodyCache.get(key));
    if (!state.bodyLoading.has(key)) {
      const p = fetchGz('data/bodies/' + key + '.json.gz').then(function (shard) {
        state.bodyCache.set(key, shard);
        state.bodyLoading.delete(key);
        return shard;
      }).catch(function (err) {
        state.bodyLoading.delete(key);
        throw err;
      });
      state.bodyLoading.set(key, p);
    }
    return state.bodyLoading.get(key);
  }

  async function translateQuery(q) {
    const cached = state.translations.get(q);
    if (cached) return cached;
    try {
      const url = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=zh-CN&tl=en&q=' +
        encodeURIComponent(q);
      const res = await fetchWithTimeout(url, 6000);
      if (res.ok) {
        const data = await res.json();
        let text = '';
        if (Array.isArray(data)) {
          if (Array.isArray(data[0])) {
            text = data.map(function (x) { return Array.isArray(x) ? x[0] : x; }).join(' ');
          } else {
            text = data.join(' ');
          }
        }
        text = String(text || '').trim();
        if (text) {
          state.translations.set(q, text);
          return text;
        }
      }
    } catch (err) { /* try the next service */ }
    try {
      const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q) + '&langpair=zh-CN|en';
      const res = await fetchWithTimeout(url, 6000);
      if (res.ok) {
        const data = await res.json();
        const text = data && data.responseData && data.responseData.translatedText;
        if (text && !/MYMEMORY WARNING/i.test(String(text))) {
          state.translations.set(q, String(text));
          return String(text);
        }
      }
    } catch (err) { /* fall back to Chinese keywords */ }
    return null;
  }

  const IDB_NAME = 'pharmasug-zh';
  const IDB_STORE = 'translations';
  let idbPromise = null;

  function openIdb() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB 不可用'));
    if (!idbPromise) {
      idbPromise = new Promise(function (resolve, reject) {
        const req = window.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function () {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
      }).catch(function (err) {
        idbPromise = null;
        throw err;
      });
    }
    return idbPromise;
  }

  function idbGet(key) {
    return openIdb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error || new Error('IndexedDB 读取失败')); };
      });
    }).catch(function () { return null; });
  }

  function idbSet(key, value) {
    return openIdb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(value, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error || new Error('IndexedDB 写入失败')); };
      });
    }).catch(function () { return false; });
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function parseGoogleTranslated(data) {
    if (!Array.isArray(data)) return '';
    if (Array.isArray(data[0])) {
      return data.map(function (x) {
        return Array.isArray(x) ? String(x[0] || '') : String(x || '');
      }).join('');
    }
    return data.map(function (x) { return String(x == null ? '' : x); }).join(' ');
  }

  async function translateTextChunk(text) {
    const url = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=zh-CN&q=' +
      encodeURIComponent(text);
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchWithTimeout(url, 30000);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        const out = parseGoogleTranslated(data).trim();
        if (!out) throw new Error('接口返回空译文');
        return out;
      } catch (err) {
        lastErr = err;
        if (attempt === 0) await sleep(1200);
      }
    }
    throw lastErr || new Error('翻译失败');
  }

  function splitTranslationChunks(text, maxLen) {
    const paragraphs = String(text).split(/\n{2,}/)
      .map(function (p) { return p.trim(); })
      .filter(Boolean);
    const units = [];
    paragraphs.forEach(function (p) {
      if (p.length <= maxLen) {
        units.push(p);
        return;
      }
      let rest = p;
      while (rest.length > maxLen) {
        const win = rest.slice(0, maxLen);
        let cut = Math.max(win.lastIndexOf('. '), win.lastIndexOf('? '),
          win.lastIndexOf('! '), win.lastIndexOf('; '));
        if (cut < maxLen * 0.5) cut = win.lastIndexOf(' ');
        if (cut <= 0) cut = maxLen;
        units.push(rest.slice(0, cut + 1).trim());
        rest = rest.slice(cut + 1).trim();
      }
      if (rest) units.push(rest);
    });
    const chunks = [];
    let current = '';
    units.forEach(function (u) {
      if (!current) {
        current = u;
      } else if (current.length + 2 + u.length <= maxLen) {
        current += '\n\n' + u;
      } else {
        chunks.push(current);
        current = u;
      }
    });
    if (current) chunks.push(current);
    return chunks;
  }

  async function setupFullTranslation(box, paper, body, token) {
    const btn = box.querySelector('#zhBtn');
    const cancel = box.querySelector('#zhCancel');
    const status = box.querySelector('#zhStatus');
    const out = box.querySelector('#zhOut');
    const pre = box.querySelector('#zhText');
    const done = box.querySelector('#zhDone');
    const total = box.querySelector('#zhTotal');
    if (!btn || !cancel || !status || !out || !pre || !done || !total) return;

    const chunks = splitTranslationChunks(body, 4500);
    const zh = {
      chunks: chunks,
      results: [],
      busy: false,
      canceled: false,
      cacheKey: 'full:v1:' + paper.id
    };
    const longNote = chunks.length > 20 ? '；这篇较长，可能需要几分钟，可随时取消' : '';
    total.textContent = chunks.length;

    function setStatus(text) {
      status.textContent = text;
    }

    function showText(text) {
      out.hidden = false;
      pre.textContent = text;
      done.textContent = zh.results.length;
    }

    const cached = await idbGet(zh.cacheKey);
    if (token !== state.paperToken || document.getElementById('zhPanel') !== box.querySelector('#zhPanel')) return;
    if (cached && typeof cached.text === 'string' && cached.text && cached.srcLength === body.length) {
      out.hidden = false;
      pre.textContent = cached.text;
      done.textContent = chunks.length;
      setStatus('已加载本机缓存（上次翻译结果）。');
      btn.hidden = true;
      cancel.hidden = true;
      return;
    }
    btn.disabled = false;
    setStatus('尚未翻译（约 ' + chunks.length + ' 段' + longNote + '）');

    btn.addEventListener('click', async function () {
      if (zh.busy || zh.results.length >= zh.chunks.length) return;
      zh.busy = true;
      zh.canceled = false;
      btn.disabled = true;
      cancel.hidden = false;
      cancel.disabled = false;
      try {
        for (let i = zh.results.length; i < zh.chunks.length; i++) {
          if (zh.canceled || token !== state.paperToken) break;
          setStatus('正在翻译第 ' + (i + 1) + '/' + zh.chunks.length + ' 段…');
          const translated = await translateTextChunk(zh.chunks[i]);
          if (zh.canceled || token !== state.paperToken) break;
          zh.results.push(translated);
          showText(zh.results.join('\n\n'));
          if (i + 1 < zh.chunks.length) await sleep(250);
        }
        if (token !== state.paperToken) return;
        if (zh.results.length >= zh.chunks.length) {
          setStatus('翻译完成，已缓存在本浏览器。');
          btn.hidden = true;
          cancel.hidden = true;
          idbSet(zh.cacheKey, {
            text: zh.results.join('\n\n'),
            srcLength: body.length,
            chunks: zh.chunks.length,
            createdAt: Date.now()
          });
        } else {
          setStatus(zh.canceled
            ? '已取消，已翻译 ' + zh.results.length + '/' + zh.chunks.length + ' 段；可继续翻译。'
            : '已停止，已翻译 ' + zh.results.length + '/' + zh.chunks.length + ' 段。');
          btn.textContent = '继续翻译';
          btn.disabled = false;
          cancel.hidden = true;
        }
      } catch (err) {
        if (token === state.paperToken) {
          setStatus('翻译失败：' + (err && err.message ? err.message : String(err)) +
            '。已翻译 ' + zh.results.length + '/' + zh.chunks.length + ' 段，可继续。');
          btn.textContent = '继续翻译';
          btn.disabled = false;
          cancel.hidden = true;
        }
      } finally {
        zh.busy = false;
      }
    });

    cancel.addEventListener('click', function () {
      if (!zh.busy) return;
      zh.canceled = true;
      cancel.disabled = true;
      setStatus('正在取消（等当前这段返回）…');
    });
  }

  async function fetchWithTimeout(url, ms) {
    const ctl = new AbortController();
    const timer = setTimeout(function () { ctl.abort(); }, ms);
    try {
      return await fetch(url, { signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function tokenize(q) {
    const s = String(q || '').replace(/[“”"]/g, ' ');
    const out = [];
    const seen = new Set();
    function add(w) {
      w = String(w || '').toLowerCase();
      if (w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w) && !seen.has(w)) {
        seen.add(w);
        out.push(w);
      }
    }
    const re = /[A-Za-z0-9][A-Za-z0-9#+_]*/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const raw = m[0].replace(/^[_#+]+|[_#+]+$/g, '');
      add(raw);
      const alpha = raw.match(/^[A-Za-z]+/);
      if (alpha) add(alpha[0]);
    }
    const versionRe = /\d+(?:\.\d+)+/g;
    while ((m = versionRe.exec(s)) !== null) {
      add(m[0]);
    }
    return out;
  }

  function zhKeywords(raw) {
    let s = String(raw || '');
    ZH_QUESTION.forEach(function (w) { s = s.split(w).join(' '); });
    const out = [];
    const seen = new Set();
    const re = /[\u4e00-\u9fff]{2,}/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (!seen.has(m[0])) {
        seen.add(m[0]);
        out.push(m[0]);
      }
    }
    return out;
  }

  function hasChinese(s) {
    return /[\u4e00-\u9fff]/.test(String(s || ''));
  }

  function normalizeZh(s) {
    return String(s || '').replace(/[您妳祢]/g, '你').replace(/嗎/g, '吗');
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

  function makeWordPattern(t, flags) {
    return new RegExp(termRegexSource(t), flags);
  }

  function buildPatterns(terms) {
    return {
      test: terms.map(function (t) { return makeWordPattern(t, 'i'); }),
      global: terms.map(function (t) { return makeWordPattern(t, 'gi'); })
    };
  }

  function phrasePattern(a, b) {
    return new RegExp(termRegexSource(a) + '\\W+' + termRegexSource(b), 'i');
  }

  function computeScoring(terms, patterns) {
    const n = state.papers.length || 1;
    const weights = {};
    terms.forEach(function (t, i) {
      let df = 0;
      state.papers.forEach(function (p) {
        if (patterns.test[i].test(p.title || '') || patterns.test[i].test(p.abstract || '')) df++;
      });
      weights[t] = Math.max(0.05, Math.log((n + 1) / (df + 1)));
    });
    const phrasePats = [];
    const phraseWeights = [];
    for (let i = 0; i < terms.length - 1; i++) {
      phrasePats.push(phrasePattern(terms[i], terms[i + 1]));
      phraseWeights.push(weights[terms[i]] + weights[terms[i + 1]]);
    }
    return { weights: weights, phrasePats: phrasePats, phraseWeights: phraseWeights };
  }

  function scoreMetadata(r, terms, zhTerms, patterns, scoring) {
    const p = r.paper;
    const title = p.title || '';
    const abstract = p.abstract || '';
    const titleZh = p.title_zh || '';
    const abstractZh = p.abstract_zh || '';
    const titleZhN = normalizeZh(titleZh);
    const abstractZhN = normalizeZh(abstractZh);
    const code = (p.code || '').toLowerCase();
    let s = 0;
    terms.forEach(function (t, i) {
      const w = scoring.weights[t];
      if (patterns.test[i].test(title)) s += 6 * w;
      if (patterns.test[i].test(abstract)) s += 2 * w;
      if (code.indexOf(stemOf(t)) === 0) s += 2 * w;
    });
    scoring.phrasePats.forEach(function (pat, i) {
      const w = scoring.phraseWeights[i];
      if (pat.test(title)) s += 4 * w;
      if (pat.test(abstract)) s += 1.5 * w;
    });
    zhTerms.forEach(function (z) {
      const zn = normalizeZh(z);
      if (zn && titleZhN.indexOf(zn) !== -1) s += 8;
      if (zn && abstractZhN.indexOf(zn) !== -1) s += 3;
    });
    r.score = s;
    return s;
  }

  function countBodyMatches(body, patterns) {
    const low = String(body || '').toLowerCase();
    const counts = new Array(patterns.global.length).fill(0);
    let any = 0;
    for (let i = 0; i < patterns.global.length; i++) {
      const re = patterns.global[i];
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

  function makeSnippet(text, terms, zhTerms, width) {
    if (!text) return '';
    const low = String(text).toLowerCase();
    const lowN = normalizeZh(low);
    let pos = -1;
    (terms || []).forEach(function (t) {
      const re = makeWordPattern(t, 'i');
      const m = re.exec(text);
      if (m && (pos === -1 || m.index < pos)) pos = m.index;
    });
    (zhTerms || []).forEach(function (z) {
      const p = lowN.indexOf(normalizeZh(z).toLowerCase());
      if (p !== -1 && (pos === -1 || p < pos)) pos = p;
    });
    if (pos === -1) pos = 0;
    const start = Math.max(0, pos - Math.floor(width * 0.35));
    const end = Math.min(text.length, pos + width);
    let s = String(text).slice(start, end).replace(/\s+/g, ' ').trim();
    if (start > 0) s = '…' + s;
    if (end < text.length) s += '…';
    return s;
  }

  function highlight(text, terms) {
    const src = escapeHtml(text || '');
    const uniq = [];
    const seen = new Set();
    (terms || []).forEach(function (t) {
      const x = String(t || '').trim();
      if (x.length < 2) return;
      const key = x.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      uniq.push(x);
    });
    if (!uniq.length) return src;
    uniq.sort(function (a, b) { return b.length - a.length; });
    const alts = uniq.map(function (t) {
      if (/^[A-Za-z0-9_]+$/.test(t)) {
        if (t.length <= 2) return '\\b' + escapeRegex(escapeHtml(t)) + '\\b';
        return '\\b' + escapeRegex(escapeHtml(stemOf(t))) + '\\w*';
      }
      return escapeRegex(escapeHtml(t));
    });
    try {
      return src.replace(new RegExp('(' + alts.join('|') + ')', 'gi'), '<mark>$1</mark>');
    } catch (err) {
      return src;
    }
  }

  function cleanSpace(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function formatInt(n) {
    const x = Number(n);
    if (!isFinite(x)) return '0';
    return x.toLocaleString('en-US');
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
})();
