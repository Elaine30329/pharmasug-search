(function () {
  'use strict';

  const STOP = new Set(`a an the and or of to in on for with by from is are was were be been being how do does did doing
what which who whom whose when where why can could should would will shall may might must i you we they it its
this that these those as at about into than then there their our your my me his her them not no if but so such
use using used vs via etc paper papers please`.split(/\s+/));

  const ZH_QUESTION = ['怎么做', '怎么', '如何', '怎样', '什么', '方法', '教程', '示例', '例子',
    '请问', '一下', '能不能', '可以', '有哪些', '哪些', '关于', '介绍', '资料',
    '论文', '文章', '我想', '想要', '谢谢', '帮忙', '帮我', '用法', '使用'];

  const SORT_LABELS = {
    relevance: '按相关度',
    newest: '最新优先',
    oldest: '最早优先'
  };

  const TRACK_ORDER = ['standards', 'programming', 'stats', 'visualization', 'ai',
    'opensource', 'rwe', 'datamgmt', 'leadership', 'posters', 'other'];

  const TRACK_LABELS = {
    standards: '数据标准与申报',
    programming: '编程与教程',
    stats: '统计与分析',
    visualization: '可视化与报告',
    ai: '人工智能',
    opensource: 'R / Python 与开源',
    rwe: '真实世界证据',
    datamgmt: '数据管理与质量',
    leadership: '领导力与职业发展',
    posters: '海报',
    other: '其他'
  };

  const TAG_ORDER = ['sdtm', 'adam', 'cdisc', 'define', 'sas', 'r', 'python', 'ai',
    'submission', 'stats', 'quality', 'visualization', 'rwe', 'data_mgmt'];

  const TAG_LABELS = {
    sdtm: 'SDTM',
    adam: 'ADaM',
    cdisc: 'CDISC',
    define: 'Define-XML',
    sas: 'SAS',
    r: 'R',
    python: 'Python',
    ai: 'AI/ML',
    submission: '申报/监管',
    stats: '统计分析',
    quality: '数据质量',
    visualization: '可视化',
    rwe: '真实世界',
    data_mgmt: '数据管理'
  };

  const TERM_ALIASES = {
    sdtmig: ['sdtm'],
    adamig: ['adam'],
    ai: ['artificial', 'intelligence'],
    ml: ['machine', 'learning'],
    llms: ['llm']
  };

  const PHRASE_ALIASES = {
    ai: ['artificial intelligence'],
    ml: ['machine learning'],
    rwe: ['real world evidence'],
    rwd: ['real world data'],
    llm: ['large language model'],
    llms: ['large language model'],
    bds: ['basic data structure'],
    ct: ['controlled terminology'],
    sdtmig: ['study data tabulation model'],
    adamig: ['analysis data model']
  };

  const state = {
    data: null,
    papers: [],
    byId: new Map(),
    byCode: new Map(),
    stats: {},
    years: [],
    version: '',
    generated: '',
    bodyVersions: {},
    bodyBase: '',
    bodyCache: new Map(),
    bodyLoading: new Map(),
    translations: new Map(),
    searchToken: 0,
    paperToken: 0,
    deepWorker: null,
    deepReject: null,
    activeDeep: null
  };

  const el = {};

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    el.form = document.getElementById('searchForm');
    el.q = document.getElementById('q');
    el.year = document.getElementById('year');
    el.deep = document.getElementById('deep');
    el.section = document.getElementById('section');
    el.tag = document.getElementById('tag');
    el.sort = document.getElementById('sort');
    el.status = document.getElementById('status');
    el.searchNote = document.getElementById('searchNote');
    el.progress = document.getElementById('progress');
    el.results = document.getElementById('results');
    el.home = document.getElementById('home');
    el.statsLine = document.getElementById('statsLine');
    el.yearBadge = document.getElementById('yearBadge');
    el.footerStats = document.getElementById('footerStats');
    el.updatedAt = document.getElementById('updatedAt');
    el.checkUpdate = document.getElementById('checkUpdate');
    el.manualUpdate = document.getElementById('manualUpdate');
    el.updateStatus = document.getElementById('updateStatus');

    state.bodyBase = new URL('data/bodies/', location.href).href;

    el.form.addEventListener('submit', onSubmit);
    el.year.addEventListener('change', function () {
      onControlChange('year');
    });
    if (el.section) el.section.addEventListener('change', function () { onControlChange('section'); });
    if (el.tag) el.tag.addEventListener('change', function () { onControlChange('tag'); });
    if (el.sort) el.sort.addEventListener('change', function () { onControlChange('sort'); });
    if (el.checkUpdate) el.checkUpdate.addEventListener('click', checkForUpdate);
    setupManualUpdateLink();
    document.addEventListener('click', onInternalClick);
    el.results.addEventListener('click', onCardClick);
    window.addEventListener('popstate', route);

    el.status.textContent = '正在加载论文索引（约 3 MB）…';
    loadVersionInfo()
      .then(function (vi) {
        state.version = vi && vi.version ? String(vi.version) : '';
        state.generated = vi && vi.generated ? String(vi.generated) : '';
        return loadPapers(state.version);
      })
      .then(function (data) {
        state.data = data;
        state.papers = data.papers || [];
        state.stats = data.stats || {};
        state.years = (data.stats && data.stats.years) || [];
        state.version = data.version || state.version || '';
        state.generated = data.generated || state.generated || '';
        state.bodyVersions = data.body_versions || {};
        state.byId.clear();
        state.byCode.clear();
        state.papers.forEach(function (p) { state.byId.set(Number(p.id), p); });
        state.papers.forEach(function (p) {
          if (!p.code) return;
          const key = normalizeCode(p.code);
          const list = state.byCode.get(key);
          if (list) list.push(p); else state.byCode.set(key, [p]);
        });
        fillYears();
        fillSections();
        fillTags();
        fillStats();
        fillUpdateInfo();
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
    if (el.yearBadge && y0 && y1) el.yearBadge.textContent = y0 + '–' + y1;
    let txt = y0 + '–' + y1 + ' 美国年会 · ' + formatInt(s.total) + ' 篇';
    if (s.fulltext != null) txt += '（全文 ' + formatInt(s.fulltext) + '）';
    txt += ' · 中文标题 ' + formatInt(s.title_zh) + ' · 中文摘要 ' + formatInt(s.abstract_zh);
    if (s.missing_pdf) txt += ' · 官网 PDF 404 ' + formatInt(s.missing_pdf) + ' 篇';
    if (s.no_text) txt += ' · 无文本 ' + formatInt(s.no_text) + ' 篇';
    el.statsLine.textContent = txt;
  }

  function fillSections() {
    if (!el.section) return;
    const counts = {};
    const labels = {};
    state.papers.forEach(function (p) {
      if (!p.track) return;
      counts[p.track] = (counts[p.track] || 0) + 1;
      if (p.track_zh) labels[p.track] = p.track_zh;
    });
    const ids = TRACK_ORDER.filter(function (id) { return counts[id]; });
    Object.keys(counts).forEach(function (id) {
      if (ids.indexOf(id) === -1) ids.push(id);
    });
    const opts = ['<option value="">全部分会场</option>'];
    ids.forEach(function (id) {
      opts.push('<option value="' + escapeHtml(id) + '">' +
        escapeHtml(labels[id] || TRACK_LABELS[id] || id) + '</option>');
    });
    el.section.innerHTML = opts.join('');
  }

  function fillTags() {
    if (!el.tag) return;
    const counts = {};
    state.papers.forEach(function (p) {
      (p.tags || []).forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
    });
    const ids = TAG_ORDER.filter(function (id) { return counts[id]; });
    Object.keys(counts).forEach(function (id) {
      if (ids.indexOf(id) === -1) ids.push(id);
    });
    const opts = ['<option value="">全部主题</option>'];
    ids.forEach(function (id) {
      opts.push('<option value="' + escapeHtml(id) + '">' +
        escapeHtml(TAG_LABELS[id] || id) + '</option>');
    });
    el.tag.innerHTML = opts.join('');
  }

  function formatGenerated(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      try { return d.toLocaleDateString('zh-CN'); } catch (err) { /* fall through */ }
    }
    return String(iso).slice(0, 10);
  }

  function fillUpdateInfo() {
    const date = formatGenerated(state.generated);
    if (el.updatedAt) el.updatedAt.textContent = date ? '数据更新：' + date : '';
    if (el.footerStats) {
      const s = state.stats || {};
      const y0 = state.years.length ? state.years[0] : '';
      const y1 = state.years.length ? state.years[state.years.length - 1] : '';
      let txt = '数据来自 PharmaSUG 官网公开论文，共 ' + formatInt(s.total) + ' 篇（' +
        escapeHtml(String(y0)) + '–' + escapeHtml(String(y1)) + '）';
      if (s.fulltext != null) txt += '，其中 ' + formatInt(s.fulltext) + ' 篇可全文检索';
      el.footerStats.textContent = txt;
    }
  }

  function readControls() {
    return {
      q: (el.q.value || '').trim(),
      year: el.year ? el.year.value : '',
      deep: !!(el.deep && el.deep.checked),
      section: el.section ? el.section.value : '',
      tag: el.tag ? el.tag.value : '',
      sort: el.sort ? (el.sort.value || 'relevance') : 'relevance'
    };
  }

  function onControlChange(kind) {
    if (!state.data) return;
    const controls = readControls();
    if (kind === 'sort' && !controls.q && !controls.year && !controls.section && !controls.tag) return;
    if (!controls.q && !controls.year && !controls.section && !controls.tag) {
      navigate('./');
      return;
    }
    navigate(buildUrl(controls));
  }

  function setupManualUpdateLink() {
    if (!el.manualUpdate) return;
    const title = '[UPDATE] 手动更新数据';
    const body = '提交此 issue 后，GitHub Actions 会自动抓取 PharmaSUG 官网并更新站点。' +
      '更新完成后请回到站点点“检查更新”。（仅仓库所有者可触发）';
    el.manualUpdate.href = 'https://github.com/Elaine30329/pharmasug-search/issues/new?title=' +
      encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
    el.manualUpdate.addEventListener('click', function () {
      if (el.updateStatus) el.updateStatus.textContent = '已打开 GitHub 更新请求页；提交后等待 Actions 完成。';
    });
  }

  function onSubmit(ev) {
    ev.preventDefault();
    const controls = readControls();
    if (!controls.q && !controls.year && !controls.section && !controls.tag) {
      navigate('./');
      return;
    }
    const href = buildUrl(controls);
    if (href !== location.search) history.pushState({}, '', href);
    if (!controls.q) {
      route();
      return;
    }
    runSearch(controls.q, controls.year, controls.deep, controls.section, controls.tag, controls.sort);
  }

  function route() {
    const params = new URLSearchParams(location.search);
    const paperId = params.get('paper');
    const code = params.get('code') || '';
    const q = (params.get('q') || '').trim();
    const year = params.get('year') || '';
    const deep = params.get('deep') === '1';
    const section = params.get('section') || '';
    const tag = params.get('tag') || '';
    let sort = params.get('sort') || 'relevance';
    if (!SORT_LABELS[sort]) sort = 'relevance';
    el.q.value = q;
    el.year.value = year && state.years.some(function (y) { return String(y) === String(year); }) ? year : '';
    el.deep.checked = deep;
    if (el.section) el.section.value = section;
    if (el.tag) el.tag.value = tag;
    if (el.sort) el.sort.value = sort;
    if (paperId) {
      const paper = state.byId.get(Number(paperId));
      if (paper) {
        showPaper(paper, q, year, deep, section, tag, sort);
      } else {
        showNotFound();
      }
      return;
    }
    if (code) {
      const list = state.byCode.get(normalizeCode(code)) || [];
      if (list.length === 1) {
        showPaper(list[0], q, year, deep, section, tag, sort);
      } else if (list.length > 1) {
        runSearch(code, year, deep, section, tag, sort);
      } else {
        showNotFound('没有找到编号为 ' + escapeHtml(code) + ' 的论文。');
      }
      return;
    }
    if (q) {
      runSearch(q, year, deep, section, tag, sort);
    } else if (year || section || tag) {
      runBrowse(year, section, tag, sort);
    } else {
      showHome();
    }
  }

  function buildUrl(params) {
    const sp = new URLSearchParams();
    if (params.paper) sp.set('paper', params.paper);
    if (params.code) sp.set('code', params.code);
    if (params.q) sp.set('q', params.q);
    if (params.year) sp.set('year', params.year);
    if (params.section) sp.set('section', params.section);
    if (params.tag) sp.set('tag', params.tag);
    if (params.sort && params.sort !== 'relevance') sp.set('sort', params.sort);
    if (params.deep && params.q) sp.set('deep', '1');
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
    stopDeepWorker('home');
    el.home.hidden = false;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '';
    document.title = 'PharmaSUG 中文检索';
    window.scrollTo(0, 0);
  }

  function stopDeepWorker(reason) {
    const reject = state.deepReject;
    state.deepReject = null;
    if (reject) {
      const err = new Error(reason || 'aborted');
      err.name = 'AbortError';
      reject(err);
    }
    if (state.deepWorker) {
      try { state.deepWorker.terminate(); } catch (err) { /* ignore */ }
      state.deepWorker = null;
    }
    state.activeDeep = null;
  }

  function beginDeepProgress(text) {
    el.progress.innerHTML = '<span id="deepProgressText"></span> ' +
      '<button type="button" id="deepCancel" class="link-button">取消全文深搜</button>';
    updateDeepProgress(text);
    const btn = document.getElementById('deepCancel');
    if (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        updateDeepProgress('正在取消全文深搜…');
        stopDeepWorker('user canceled');
      });
    }
  }

  function updateDeepProgress(text) {
    const span = document.getElementById('deepProgressText');
    if (span) span.textContent = text;
    else el.progress.textContent = text;
  }

  function clearDeepProgress() {
    el.progress.textContent = '';
  }

  function trackLabel(id) {
    return TRACK_LABELS[id] || id || '';
  }

  function tagLabel(id) {
    return TAG_LABELS[id] || id || '';
  }

  function buildSearchNotes(ctx) {
    const notes = [];
    if (ctx.chinese) {
      if (ctx.translated) {
        const termsTxt = (ctx.terms || []).join(', ') || '（无英文词）';
        const prefix = ctx.translationSource === 'local'
          ? '外部翻译不可用，已用本地术语表'
          : '中文问题已译为';
        notes.push(prefix + '：<i>' + escapeHtml(ctx.en) + '</i> → 检索词 ' +
          escapeHtml(termsTxt));
      } else {
        notes.push('翻译接口暂时不可用，已直接用中文关键词检索。');
      }
    }
    if (ctx.zhTerms && ctx.zhTerms.length) {
      notes.push('同时匹配中文标题/摘要：' + escapeHtml(ctx.zhTerms.join('、')));
    }
    if (ctx.section) notes.push('分会场：' + escapeHtml(trackLabel(ctx.section)));
    if (ctx.tag) notes.push('主题：' + escapeHtml(tagLabel(ctx.tag)));
    if (ctx.deep || ctx.autoDeep) {
      if (!ctx.deepRan) {
        if (ctx.deep && ctx.terms && ctx.terms.length && ctx.inScopeCount === 0) {
          notes.push('当前筛选范围内没有论文，未执行全文深搜。');
        } else {
          notes.push('没有英文检索词，未执行全文深搜；本次按中文标题/摘要匹配。');
        }
      } else if (ctx.deepError) {
        notes.push('<span class="error">全文加载失败：' +
          escapeHtml(ctx.deepError.message || String(ctx.deepError)) +
          '；以下仍按标题/摘要排序。</span>');
      } else if (ctx.deepCanceled) {
        notes.push('已取消全文深搜，已扫描 ' + formatInt(ctx.deepScanned || 0) + '/' +
          formatInt(ctx.deepTotal || 0) + ' 个年份；以下为当前结果。');
      } else if (ctx.deepRunning) {
        notes.push('全文深搜进行中：已扫描 ' + formatInt(ctx.deepScanned || 0) + '/' +
          formatInt(ctx.deepTotal || 0) + ' 个年份（正文命中 ' +
          formatInt(ctx.deepBodyHits || 0) + ' 篇）…');
      } else {
        const scope = ctx.year ? ' ' + ctx.year + ' 年' : '全部年份';
        const lead = ctx.autoDeep
          ? '标题/摘要没有结果，已自动搜索全文' + (ctx.year ? '（' + ctx.year + ' 年）' : '')
          : '全文深搜已扫描' + scope;
        notes.push(lead + '，正文命中 ' + formatInt(ctx.deepBodyHits || 0) + ' 篇。');
      }
    }
    return notes;
  }

  function sortSearchResults(ranked, sort) {
    if (sort === 'newest') {
      ranked.sort(function (a, b) {
        return (Number(b.paper.year) - Number(a.paper.year)) || (b.score - a.score);
      });
    } else if (sort === 'oldest') {
      ranked.sort(function (a, b) {
        return (Number(a.paper.year) - Number(b.paper.year)) || (b.score - a.score);
      });
    } else {
      ranked.sort(function (a, b) { return b.score - a.score; });
    }
    return ranked;
  }

  function startDeepScan(ctx, results, token) {
    return new Promise(function (resolve, reject) {
      if (!window.Worker) {
        reject(new Error('当前浏览器不支持 Web Worker'));
        return;
      }
      let worker;
      try {
        worker = new Worker('assets/body-worker.js?v=1');
      } catch (err) {
        reject(err);
        return;
      }
      const jobId = 'deep-' + Date.now() + '-' + Math.random();
      const resultById = new Map(results.map(function (r) {
        return [Number(r.paper.id), r];
      }));
      const years = ctx.year
        ? [String(ctx.year)]
        : state.years.slice().sort(function (a, b) { return Number(b) - Number(a); })
          .map(function (y) { return String(y); });
      const versions = {};
      years.forEach(function (y) {
        versions[y] = (state.bodyVersions && state.bodyVersions[y]) || state.version || '';
      });
      const patternSources = (ctx.patterns.global || []).map(function (re) { return re.source; });
      const weights = (ctx.terms || []).map(function (t) {
        return (ctx.scoring.weights && ctx.scoring.weights[t]) || 0;
      });
      let finished = false;

      state.deepWorker = worker;
      state.deepReject = reject;
      state.activeDeep = { jobId: jobId };
      ctx.deepTotal = years.length;
      ctx.deepScanned = 0;
      ctx.deepBodyHits = 0;

      function cleanup() {
        if (finished) return;
        finished = true;
        if (state.deepWorker === worker) state.deepWorker = null;
        if (state.deepReject === reject) state.deepReject = null;
        state.activeDeep = null;
        try { worker.terminate(); } catch (err) { /* ignore */ }
      }

      worker.onmessage = function (ev) {
        const msg = ev.data || {};
        if (msg.jobId !== jobId) return;
        if (token !== state.searchToken) {
          cleanup();
          reject(new Error('search changed'));
          return;
        }
        if (msg.type === 'partial') {
          ctx.deepScanned = Number(msg.scanned) || ctx.deepScanned;
          ctx.deepTotal = Number(msg.total) || ctx.deepTotal;
          ctx.deepBodyHits = Number(msg.bodyHits) || ctx.deepBodyHits;
          (msg.hits || []).forEach(function (hit) {
            const r = resultById.get(Number(hit.id));
            if (!r) return;
            r.score += Number(hit.bonus) || 0;
            r.bodyHit = true;
            if (hit.snippet) r.bodySnippet = hit.snippet;
          });
          if (typeof ctx.onProgress === 'function') ctx.onProgress();
        } else if (msg.type === 'done') {
          ctx.deepScanned = Number(msg.scanned) || years.length;
          ctx.deepTotal = Number(msg.total) || years.length;
          ctx.deepBodyHits = Number(msg.bodyHits) || ctx.deepBodyHits;
          cleanup();
          resolve();
        } else if (msg.type === 'error') {
          cleanup();
          reject(new Error(msg.message || '全文检索失败'));
        }
      };
      worker.onerror = function (ev) {
        if (finished) return;
        cleanup();
        reject(new Error(ev && ev.message ? ev.message : '全文检索 Worker 出错'));
      };

      try {
        worker.postMessage({
          type: 'scan',
          jobId: jobId,
          years: years,
          versions: versions,
          terms: ctx.terms,
          weights: weights,
          patternSources: patternSources,
          allowedIds: results.map(function (r) { return Number(r.paper.id); }),
          bodyBase: state.bodyBase
        });
      } catch (err) {
        cleanup();
        reject(err);
      }
    });
  }

  async function runSearch(q, year, deep, section, tag, sort) {
    const token = ++state.searchToken;
    state.paperToken++;
    stopDeepWorker('new search');
    el.home.hidden = true;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '正在检索…';
    document.title = q + ' · PharmaSUG 检索';
    window.scrollTo(0, 0);
    if (!SORT_LABELS[sort]) sort = 'relevance';

    const chinese = hasChinese(q);
    let en = q;
    let translated = null;
    let translationSource = '';
    let localEn = '';
    if (chinese) {
      el.status.textContent = '正在把中文问题翻成英文…';
      const tr = await translateQuery(q);
      if (token !== state.searchToken) return;
      localEn = (tr && tr.local) || '';
      if (tr && tr.text) {
        en = tr.text;
        translated = tr.text;
        translationSource = tr.source || '';
      } else {
        el.status.textContent = '翻译暂时不可用，改用中文关键词检索…';
      }
    }

    const localTerms = chinese ? tokenize(localEn) : [];
    const baseTerms = uniqueStrings(tokenize(en).concat(localTerms));
    const zhTerms = chinese ? zhKeywords(q) : [];
    if (!baseTerms.length && !zhTerms.length) {
      el.status.textContent = '';
      renderEmpty(q, baseTerms, zhTerms, {
        q: q, en: en, translated: translated, translationSource: translationSource,
        chinese: chinese, terms: [], zhTerms: zhTerms, year: year, deep: deep,
        section: section, tag: tag, sort: sort, deepRan: false, autoDeep: false,
        deepRunning: false, deepCanceled: false, deepError: null,
        deepScanned: 0, deepTotal: 0, deepBodyHits: 0
      });
      return;
    }

    const terms = expandTerms(baseTerms);
    const patterns = buildPatterns(terms);
    const scoring = computeScoring(baseTerms, terms, patterns, en);
    const inScope = state.papers.filter(function (p) {
      if (year && String(p.year) !== String(year)) return false;
      if (section && p.track !== section) return false;
      if (tag && (p.tags || []).indexOf(tag) === -1) return false;
      return true;
    });
    const results = inScope.map(function (p) {
      const r = { paper: p, score: 0, bodySnippet: '', bodyHit: false };
      r.score = scoreMetadata(r, terms, zhTerms, patterns, scoring);
      return r;
    });

    const metadataHits = results.reduce(function (n, r) { return n + (r.score > 0 ? 1 : 0); }, 0);
    let deepRan = !!(deep && terms.length && results.length);
    let autoDeep = false;
    if (!deepRan && metadataHits === 0 && terms.length && results.length) {
      deepRan = true;
      autoDeep = true;
    }
    const ctx = {
      q: q, en: en, translated: translated, translationSource: translationSource,
      chinese: chinese, terms: terms, zhTerms: zhTerms, baseTerms: baseTerms,
      year: year, deep: deep, deepRan: deepRan, autoDeep: autoDeep,
      deepBodyHits: 0, deepError: null, deepRunning: deepRan,
      deepCanceled: false, deepScanned: 0,
      deepTotal: deepRan ? (year ? 1 : state.years.length) : 0,
      section: section, tag: tag, sort: sort,
      patterns: patterns, scoring: scoring, onProgress: null,
      inScopeCount: inScope.length
    };

    function paint(partial) {
      const ranked = sortSearchResults(results.filter(function (r) {
        return r.score > 0;
      }), sort);
      if (!ranked.length) {
        if (partial) return;
        clearDeepProgress();
        renderEmpty(q, terms, zhTerms, ctx);
        return;
      }
      const top = ranked.slice(0, 40);
      renderResults(top, ranked.length, ctx, partial);
    }

    if (!deepRan) {
      el.status.textContent = '';
      paint(false);
      return;
    }

    beginDeepProgress(autoDeep
      ? '标题/摘要没有结果，正在自动加载全文再搜（首次约 22 MB）…'
      : '全文深搜：正在加载正文分片…');
    if (metadataHits === 0) {
      el.results.innerHTML = '<div class="loading">' +
        (autoDeep ? '标题/摘要没有结果，正在搜索全文…' : '正在搜索全文…') + '</div>';
    } else {
      el.status.textContent = '';
      paint(true);
    }
    ctx.onProgress = function () {
      updateDeepProgress((ctx.autoDeep ? '自动全文搜索：' : '全文深搜：') +
        '已扫描 ' + formatInt(ctx.deepScanned) + '/' + formatInt(ctx.deepTotal) +
        ' 年（正文命中 ' + formatInt(ctx.deepBodyHits) + ' 篇）…');
      paint(true);
    };

    try {
      await startDeepScan(ctx, results, token);
      if (token !== state.searchToken) return;
      ctx.deepRunning = false;
      ctx.deepScanned = ctx.deepTotal;
      el.status.textContent = '';
      clearDeepProgress();
      paint(false);
    } catch (err) {
      if (token !== state.searchToken) return;
      ctx.deepRunning = false;
      if (err && err.name === 'AbortError') {
        ctx.deepCanceled = true;
      } else {
        ctx.deepError = err;
      }
      el.status.textContent = '';
      clearDeepProgress();
      paint(false);
    }
  }

  function runBrowse(year, section, tag, sort) {
    state.searchToken++;
    state.paperToken++;
    stopDeepWorker('browse');
    el.home.hidden = true;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '';
    window.scrollTo(0, 0);
    if (!SORT_LABELS[sort]) sort = 'relevance';

    const papers = state.papers.filter(function (p) {
      if (year && String(p.year) !== String(year)) return false;
      if (section && p.track !== section) return false;
      if (tag && (p.tags || []).indexOf(tag) === -1) return false;
      return true;
    });
    function cmpCode(a, b) {
      return String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true });
    }
    if (sort === 'newest') {
      papers.sort(function (a, b) {
        return (Number(b.year) - Number(a.year)) || cmpCode(a, b);
      });
    } else if (sort === 'oldest') {
      papers.sort(function (a, b) {
        return (Number(a.year) - Number(b.year)) || cmpCode(a, b);
      });
    } else if (year) {
      papers.sort(cmpCode);
    } else {
      papers.sort(function (a, b) {
        return (Number(b.year) - Number(a.year)) || cmpCode(a, b);
      });
    }

    const notes = [];
    if (section) notes.push('分会场：' + escapeHtml(trackLabel(section)));
    if (tag) notes.push('主题：' + escapeHtml(tagLabel(tag)));
    el.searchNote.innerHTML = notes.length
      ? '<div class="translate">' + notes.join('<br>') + '</div>'
      : '';

    const scope = year ? escapeHtml(String(year)) + ' 年' : '全部年份';
    document.title = (year ? year + ' 年' : (section || tag ? '筛选结果' : 'PharmaSUG 中文检索')) +
      ' · PharmaSUG 检索';
    if (!papers.length) {
      el.results.innerHTML = '<div class="empty">没有符合条件的论文。可以放宽分会场/主题或年份筛选。</div>';
      return;
    }
    let sortLabel;
    if (sort === 'newest') sortLabel = SORT_LABELS.newest;
    else if (sort === 'oldest') sortLabel = SORT_LABELS.oldest;
    else if (year) sortLabel = '按编号';
    else sortLabel = '按年份倒序';
    const ctx = {
      q: '', en: '', translated: null, translationSource: '', chinese: false,
      terms: [], zhTerms: [], baseTerms: [], year: year, deep: false,
      deepRan: false, autoDeep: false, deepBodyHits: 0, deepError: null,
      deepRunning: false, deepCanceled: false, deepScanned: 0, deepTotal: 0,
      section: section, tag: tag, sort: sort
    };
    const head = '<div class="result-head">' + scope + ' · 共 ' +
      formatInt(papers.length) + ' 篇（' + sortLabel + '）</div>';
    el.results.innerHTML = head + papers.map(function (p) {
      return cardHtml({ paper: p, score: 0, bodySnippet: '', bodyHit: false }, ctx);
    }).join('');
  }

  function renderResults(top, total, ctx, partial) {
    const notes = buildSearchNotes(ctx);
    el.searchNote.innerHTML = notes.length
      ? '<div class="translate">' + notes.join('<br>') + '</div>'
      : '';
    if (!partial) el.progress.textContent = '';
    const sortLabel = SORT_LABELS[ctx.sort] || SORT_LABELS.relevance;
    let head = '“' + escapeHtml(ctx.q) + '” 显示前 ' + top.length +
      ' 篇（共 ' + formatInt(total) + ' 篇候选，' + sortLabel + '）';
    if (partial) head += ' · 全文扫描中';
    const headHtml = '<div class="result-head">' + head + '</div>';
    el.results.innerHTML = headHtml + top.map(function (r) { return cardHtml(r, ctx); }).join('');
  }

  function flagsHtml(p) {
    const parts = [];
    if (p.pdf_status === 'missing_pdf') {
      parts.push('<span class="flag warn">官网 PDF 404</span>');
    } else if (p.pdf_status === 'no_text') {
      parts.push('<span class="flag warn">无全文文本</span>');
    }
    return parts.length ? '<div class="flags">' + parts.join('') + '</div>' : '';
  }

  function topicsHtml(p, limit) {
    const n = limit || 4;
    const tags = (p.tags || []).slice(0, n).map(function (t) {
      return '<span class="topic">' + escapeHtml(TAG_LABELS[t] || t) + '</span>';
    });
    return tags.length ? '<div class="topics">' + tags.join('') + '</div>' : '';
  }

  function cardHtml(r, ctx) {
    const p = r.paper;
    const detailHref = buildUrl({
      paper: p.id, q: ctx.q, year: ctx.year, deep: ctx.deep,
      section: ctx.section, tag: ctx.tag, sort: ctx.sort
    });
    const detail = escapeHtml(detailHref);
    const title = p.title_zh || p.title;
    const terms = ctx.terms || [];
    const zhTerms = ctx.zhTerms || [];
    const hlTerms = terms.concat(zhTerms);
    const orig = p.title_zh
      ? '<div class="orig">' + highlight(p.title, terms) + '</div>'
      : '';
    const abstractEn = cleanSpace(p.abstract || '');
    const abstractZh = cleanSpace(p.abstract_zh || '');
    let absHtml = '';
    if (abstractZh) {
      absHtml += '<p class="zhabs">' + highlight(abstractZh.slice(0, 1400), hlTerms) +
        (abstractZh.length > 1400 ? '…' : '') + '</p>';
      if (abstractEn) {
        absHtml += '<details class="enabsbox"><summary>英文摘要</summary><p class="enabs">' +
          highlight(abstractEn.slice(0, 1800), terms) +
          (abstractEn.length > 1800 ? '…' : '') + '</p></details>';
      }
    } else if (abstractEn) {
      absHtml = '<p class="enabs">' + highlight(abstractEn.slice(0, 1400), terms) +
        (abstractEn.length > 1400 ? '…' : '') + '</p>';
    } else {
      absHtml = '<p class="muted noabs">暂无摘要。</p>';
    }

    let snippet = '';
    let kind = '';
    if (r.bodySnippet) {
      snippet = r.bodySnippet;
      kind = '正文命中';
    } else {
      const absZhN = normalizeZh(abstractZh);
      const useZh = abstractZh && zhTerms.some(function (z) {
        return absZhN.indexOf(normalizeZh(z)) !== -1;
      });
      const base = useZh ? abstractZh : (abstractEn || abstractZh);
      if (base) {
        snippet = makeSnippet(base, terms, zhTerms, 300);
        kind = '摘要';
      }
    }
    const readLabel = p.has_text === false ? '查看详情 →' : '阅读全文 →';
    const readHref = detail + (p.has_text === false ? '' : '#fulltext');
    const pdfLink = p.pdf_status === 'missing_pdf'
      ? ''
      : '<a href="' + escapeHtml(p.pdf_url || '#') + '" target="_blank" rel="noopener">原文 PDF</a>';
    const snippetHtml = (snippet || r.bodySnippet)
      ? '<div class="snippet">' + (kind ? '<span class="tag">' + kind + '</span>' : '') +
        highlight(snippet || '', hlTerms) + '</div>'
      : '';
    return '<article data-href="' + detail + '">' +
      '<h2><a class="titlelink" data-internal href="' + detail + '">' + highlight(title, hlTerms) + '</a></h2>' +
      orig +
      '<div class="meta">' + escapeHtml(String(p.year)) + ' · ' + escapeHtml(p.section || '') +
      ' · ' + escapeHtml(p.code || '') + '</div>' +
      flagsHtml(p) +
      '<div class="authors">' + escapeHtml(p.authors || '') + '</div>' +
      topicsHtml(p, 4) +
      absHtml +
      snippetHtml +
      '<div class="links">' +
      '<a class="readlink" data-internal href="' + readHref + '">' + readLabel + '</a>' +
      pdfLink +
      '<a href="' + escapeHtml(p.page_url || '#') + '" target="_blank" rel="noopener">会议目录</a>' +
      '</div></article>';
  }

  function relatedPapers(paper) {
    const tags = new Set(paper.tags || []);
    const section = paper.section || '';
    const track = paper.track || '';
    const firstAuthor = String(paper.authors || '').split('|')[0].trim().toLowerCase();
    const scored = [];
    state.papers.forEach(function (p) {
      if (Number(p.id) === Number(paper.id)) return;
      let score = 0;
      if (section && p.section === section) score += 3;
      if (track && p.track === track) score += 1;
      (p.tags || []).forEach(function (t) {
        if (tags.has(t)) score += 2;
      });
      if (firstAuthor) {
        const a = String(p.authors || '').split('|')[0].trim().toLowerCase();
        if (a && a === firstAuthor) score += 2;
      }
      if (Number(p.year) === Number(paper.year)) score += 1;
      if (score > 0) scored.push({ paper: p, score: score, year: Number(p.year) });
    });
    scored.sort(function (a, b) {
      return (b.score - a.score) || (b.year - a.year);
    });
    return scored.slice(0, 6).map(function (x) { return x.paper; });
  }

  function relatedHtml(paper, ctx) {
    const list = relatedPapers(paper);
    if (!list.length) return '';
    const items = list.map(function (p) {
      const href = buildUrl({
        paper: p.id, q: ctx.q, year: ctx.year, deep: ctx.deep,
        section: ctx.section, tag: ctx.tag, sort: ctx.sort
      });
      return '<li><a data-internal href="' + escapeHtml(href) + '">' +
        escapeHtml(p.title_zh || p.title) + '</a>' +
        '<span class="related-meta">' + escapeHtml(String(p.year)) + ' · ' +
        escapeHtml(p.code || '') + ' · ' + escapeHtml(p.section || '') + '</span></li>';
    });
    return '<div class="related-box"><h3>相关论文</h3><ul class="related">' +
      items.join('') + '</ul></div>';
  }

  function bibtexEscape(s) {
    return String(s || '').replace(/\\/g, '\\textbackslash{}')
      .replace(/([&%#_])/g, '\\$1');
  }

  function bibtexKey(paper) {
    return 'pharmasug' + paper.year + normalizeCode(paper.code);
  }

  function bibtexFor(paper) {
    const authors = String(paper.authors || '').split('|')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    const fields = [];
    if (authors.length) fields.push('  author = {' + authors.join(' and ') + '}');
    fields.push('  title = {' + bibtexEscape(paper.title || '') + '}');
    fields.push('  booktitle = {PharmaSUG ' + paper.year + ' US Conference Proceedings}');
    fields.push('  year = {' + paper.year + '}');
    if (paper.code) fields.push('  note = {Paper ' + paper.code + '}');
    if (paper.pdf_url) fields.push('  url = {' + paper.pdf_url + '}');
    return '@inproceedings{' + bibtexKey(paper) + ',\n' + fields.join(',\n') + '\n}';
  }

  function fallbackCopy(text) {
    return new Promise(function (resolve, reject) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (ok) resolve(); else reject(new Error('复制失败'));
      } catch (err) {
        reject(err);
      }
    });
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () {
        return fallbackCopy(text);
      });
    }
    return fallbackCopy(text);
  }

  async function showPaper(paper, q, year, deep, section, tag, sort) {
    const token = ++state.paperToken;
    state.searchToken++;
    stopDeepWorker('paper');
    el.home.hidden = true;
    el.results.innerHTML = '';
    el.searchNote.innerHTML = '';
    el.progress.textContent = '';
    el.status.textContent = '';
    document.title = (paper.title_zh || paper.title) + ' · PharmaSUG';
    window.scrollTo(0, 0);
    const focusFull = location.hash === '#fulltext' || location.hash === '#fulltextBox';

    const cached = q ? state.translations.get(q) : null;
    const local = hasChinese(q) ? localTranslateQuery(q) : '';
    const terms = tokenize(cached || local || q || '');
    const zhTerms = hasChinese(q) ? zhKeywords(q) : [];
    const hlTerms = terms.concat(zhTerms);
    const hasContext = !!(q || year || section || tag || sort !== 'relevance');
    const backHref = hasContext
      ? buildUrl({ q: q, year: year, deep: deep, section: section, tag: tag, sort: sort })
      : './';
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
    if (!absHtml.length) absHtml.push('<p class="muted noabs">暂无摘要。</p>');

    const hasText = paper.has_text !== false;
    let fullInitial = '';
    if (!hasText) {
      if (paper.pdf_status === 'missing_pdf') {
        fullInitial = '<p class="muted">官网 PDF 已失效，暂无全文文本。</p>';
      } else if (paper.pdf_status === 'no_text') {
        fullInitial = '<p class="muted">官网 PDF 存在，但抽不出可检索的全文文本；请直接打开 PDF。</p>';
      } else {
        fullInitial = '<p class="muted">这篇论文没有可用的全文文本。</p>';
      }
    } else {
      fullInitial = '<div class="loading">正在加载 ' + paper.year + ' 年全文…</div>';
    }
    const pdfLink = paper.pdf_status === 'missing_pdf'
      ? ''
      : '<a href="' + escapeHtml(paper.pdf_url || '#') + '" target="_blank" rel="noopener">原文 PDF</a>';
    const codeLink = paper.code
      ? '<a data-internal href="' + escapeHtml(buildUrl({ code: paper.code })) +
        '" title="编号直达链接">编号直达</a>'
      : '';
    const ctx = { q: q, year: year, deep: deep, section: section, tag: tag, sort: sort };

    el.results.innerHTML = '<article class="paper">' +
      '<a class="backlink" data-internal href="' + escapeHtml(backHref) + '">← 返回' +
      (hasContext ? '结果' : '首页') + '</a>' +
      '<h1>' + highlight(title, hlTerms) + '</h1>' + orig +
      '<div class="meta">' + escapeHtml(String(paper.year)) + ' · ' + escapeHtml(paper.section || '') +
      ' · ' + escapeHtml(paper.code || '') + '</div>' +
      flagsHtml(paper) +
      '<div class="authors">' + escapeHtml(paper.authors || '') + '</div>' +
      topicsHtml(paper, 12) +
      absHtml.join('') +
      '<div class="links">' +
      '<a href="#fulltextBox">全文 ↓</a>' +
      pdfLink +
      '<a href="' + escapeHtml(paper.page_url || '#') + '" target="_blank" rel="noopener">会议目录</a>' +
      codeLink +
      '<button type="button" class="btn-ghost small" id="copyBib">复制 BibTeX 引用</button>' +
      '<span id="bibStatus" class="muted"></span>' +
      '</div>' +
      '<h3>全文</h3>' +
      '<div id="fulltextBox">' + fullInitial + '</div>' +
      '<div id="relatedBox">' + relatedHtml(paper, ctx) + '</div>' +
      '</article>';

    const bibBtn = document.getElementById('copyBib');
    if (bibBtn) {
      bibBtn.addEventListener('click', function () {
        const status = document.getElementById('bibStatus');
        copyText(bibtexFor(paper)).then(function () {
          if (status) status.textContent = '已复制 BibTeX';
          bibBtn.textContent = '已复制';
          setTimeout(function () { bibBtn.textContent = '复制 BibTeX 引用'; }, 1800);
        }).catch(function () {
          if (status) status.textContent = '复制失败，请手动选择文本';
        });
      });
    }

    const box = document.getElementById('fulltextBox');
    if (focusFull && box) box.scrollIntoView({ block: 'start' });
    if (!hasText) return;
    try {
      const shard = await ensureBodyYear(paper.year);
      if (token !== state.paperToken) return;
      const body = shard[String(paper.id)] || '';
      if (!body.trim()) {
        box.innerHTML = '<p class="muted">这篇论文没有可用的全文文本。' +
          (paper.pdf_status === 'missing_pdf' ? '' : '可直接打开原文 PDF。') + '</p>';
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
      if (btn) btn.addEventListener('click', function () {
        showPaper(paper, q, year, deep, section, tag, sort);
      });
    }
  }

  function renderEmpty(q, terms, zhTerms, ctx) {
    el.progress.innerHTML = '';
    el.status.textContent = '';
    if (ctx) {
      const notes = buildSearchNotes(ctx);
      el.searchNote.innerHTML = notes.length
        ? '<div class="translate">' + notes.join('<br>') + '</div>'
        : '';
    }
    const tips = [];
    if (terms.length) tips.push('英文检索词：' + escapeHtml(terms.join(', ')));
    if (zhTerms.length) tips.push('中文关键词：' + escapeHtml(zhTerms.join('、')));
    el.results.innerHTML = '<div class="empty">没有找到结果。' +
      (tips.length ? '<br>' + tips.join('<br>') : '') +
      '<br>试试更短的关键词、换个英文术语、放宽分会场/主题筛选，' +
      '或勾选“全文深搜”。论文编号可直接搜 <code>DS-265</code>。</div>';
    document.title = q + ' · PharmaSUG 检索';
  }

  function showNotFound(message) {
    stopDeepWorker('not found');
    el.home.hidden = true;
    el.results.innerHTML = '<div class="empty">' +
      (message || '没有找到这篇论文。可以返回首页重新检索。') + '</div>';
    el.searchNote.innerHTML = '';
    el.progress.innerHTML = '';
    el.status.textContent = '';
    document.title = '未找到论文 · PharmaSUG';
  }

  async function loadVersionInfo() {
    try {
      const res = await fetchWithTimeout('data/version.json?t=' + Date.now(), 8000, { cache: 'no-store' });
      if (!res.ok) return null;
      return await res.json();
    } catch (err) {
      return null;
    }
  }

  async function loadPapers(version) {
    const suffix = version ? '?v=' + encodeURIComponent(version) : '';
    try {
      return await fetchGz('data/papers.json.gz' + suffix);
    } catch (err) {
      if (version) return await fetchGz('data/papers.json.gz');
      throw err;
    }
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
      const version = (state.bodyVersions && state.bodyVersions[key]) || state.version || '';
      const load = (window.PharmaDataCache && typeof window.PharmaDataCache.getBodyYear === 'function')
        ? window.PharmaDataCache.getBodyYear(key, version, state.bodyBase)
        : fetchGz('data/bodies/' + key + '.json.gz');
      const p = load.then(function (shard) {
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

  function localTranslateQuery(q) {
    try {
      if (window.PharmaZhGlossary && typeof window.PharmaZhGlossary.translate === 'function') {
        return window.PharmaZhGlossary.translate(q) || '';
      }
    } catch (err) { /* ignore glossary failures */ }
    return '';
  }

  async function translateExternal(q) {
    try {
      const url = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=zh-CN&tl=en&q=' +
        encodeURIComponent(q);
      const res = await fetchWithTimeout(url, 3000);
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
        if (text) return text;
      }
    } catch (err) { /* try the next service */ }
    try {
      const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q) + '&langpair=zh-CN|en';
      const res = await fetchWithTimeout(url, 3000);
      if (res.ok) {
        const data = await res.json();
        const text = data && data.responseData && data.responseData.translatedText;
        if (text && !/MYMEMORY WARNING/i.test(String(text))) {
          return String(text);
        }
      }
    } catch (err) { /* fall back to Chinese keywords */ }
    return '';
  }

  async function translateQuery(q) {
    const local = localTranslateQuery(q);
    const cached = state.translations.get(q);
    if (cached) {
      return { text: cached, source: 'cache', local: local };
    }
    const external = await translateExternal(q);
    if (external) {
      state.translations.set(q, external);
      return { text: external, source: 'external', local: local };
    }
    if (local) {
      state.translations.set(q, local);
      return { text: local, source: 'local', local: local };
    }
    return { text: '', source: null, local: '' };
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

  async function fetchWithTimeout(url, ms, options) {
    const ctl = new AbortController();
    const timer = setTimeout(function () { ctl.abort(); }, ms);
    try {
      const opts = Object.assign({}, options || {}, { signal: ctl.signal });
      return await fetch(url, opts);
    } finally {
      clearTimeout(timer);
    }
  }

  async function checkForUpdate() {
    if (!el.checkUpdate || el.checkUpdate.disabled) return;
    el.checkUpdate.disabled = true;
    if (el.updateStatus) el.updateStatus.textContent = '正在检查更新…';
    try {
      const vi = await loadVersionInfo();
      if (!vi || !vi.version) throw new Error('无法获取版本信息');
      if (state.version && vi.version !== state.version) {
        if (el.updateStatus) el.updateStatus.textContent = '发现新版本，正在刷新…';
        location.reload();
        return;
      }
      const date = formatGenerated(vi.generated || state.generated);
      if (el.updateStatus) {
        el.updateStatus.textContent = '已是最新' + (date ? '（数据更新：' + date + '）' : '');
      }
    } catch (err) {
      if (el.updateStatus) el.updateStatus.textContent = '检查更新失败，请稍后重试';
    } finally {
      el.checkUpdate.disabled = false;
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

  function normalizeCode(s) {
    return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function extractCodeQueries(text) {
    const out = [];
    const re = /\b([A-Za-z]{2,3})[-\s]?(\d{2,4})([A-Za-z]?)\b/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
      const code = normalizeCode((m[1] || '') + (m[2] || '') + (m[3] || ''));
      if (code && out.indexOf(code) === -1) out.push(code);
    }
    return out;
  }

  function normalizePhrase(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  function uniqueStrings(list) {
    const out = [];
    const seen = new Set();
    (list || []).forEach(function (x) {
      if (!x || seen.has(x)) return;
      seen.add(x);
      out.push(x);
    });
    return out;
  }

  function expandTerms(terms) {
    const out = (terms || []).slice();
    const seen = new Set(out);
    (terms || []).forEach(function (t) {
      (TERM_ALIASES[t] || []).forEach(function (a) {
        if (!seen.has(a)) {
          seen.add(a);
          out.push(a);
        }
      });
    });
    return out;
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

  function phrasePatternFromTokens(parts) {
    return new RegExp(parts.map(termRegexSource).join('\\W+'), 'i');
  }

  function computeScoring(baseTerms, terms, patterns, rawEnglish) {
    const n = state.papers.length || 1;
    const weights = {};
    const baseSet = new Set(baseTerms);
    terms.forEach(function (t, i) {
      let df = 0;
      state.papers.forEach(function (p) {
        if (patterns.test[i].test(p.title || '') || patterns.test[i].test(p.abstract || '')) df++;
      });
      const factor = baseSet.has(t) ? 1 : 0.65;
      weights[t] = Math.max(0.05, Math.log((n + 1) / (df + 1))) * factor;
    });
    const phrasePats = [];
    const phraseWeights = [];
    for (let i = 0; i < baseTerms.length - 1; i++) {
      phrasePats.push(phrasePattern(baseTerms[i], baseTerms[i + 1]));
      phraseWeights.push((weights[baseTerms[i]] || 0) + (weights[baseTerms[i + 1]] || 0));
    }
    const aliasPats = [];
    const aliasWeights = [];
    baseTerms.forEach(function (t) {
      (PHRASE_ALIASES[t] || []).forEach(function (alias) {
        const parts = tokenize(alias);
        if (parts.length < 2) return;
        aliasPats.push(phrasePatternFromTokens(parts));
        aliasWeights.push(Math.max(0.35, (weights[t] || 0.5) * 0.8));
      });
    });
    return {
      weights: weights,
      phrasePats: phrasePats,
      phraseWeights: phraseWeights,
      aliasPats: aliasPats,
      aliasWeights: aliasWeights,
      phraseNorm: normalizePhrase(rawEnglish),
      codeQueries: extractCodeQueries(rawEnglish)
    };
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
    if (scoring.codeQueries && scoring.codeQueries.length) {
      const codeNorm = normalizeCode(p.code);
      if (codeNorm && scoring.codeQueries.indexOf(codeNorm) !== -1) s += 200;
    }
    if (scoring.phraseNorm && scoring.phraseNorm.length >= 8 &&
        scoring.phraseNorm.indexOf(' ') !== -1) {
      if (normalizePhrase(title).indexOf(scoring.phraseNorm) !== -1) s += 20;
      if (normalizePhrase(abstract).indexOf(scoring.phraseNorm) !== -1) s += 5;
    }
    terms.forEach(function (t, i) {
      const w = scoring.weights[t] || 0;
      if (patterns.test[i].test(title)) s += 6 * w;
      if (patterns.test[i].test(abstract)) s += 2 * w;
      if (code.indexOf(stemOf(t)) === 0) s += 2 * w;
    });
    scoring.phrasePats.forEach(function (pat, i) {
      const w = scoring.phraseWeights[i];
      if (pat.test(title)) s += 4 * w;
      if (pat.test(abstract)) s += 1.5 * w;
    });
    scoring.aliasPats.forEach(function (pat, i) {
      const w = scoring.aliasWeights[i];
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
