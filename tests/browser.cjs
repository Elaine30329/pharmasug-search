#!/usr/bin/env node
'use strict';

/**
 * Browser regression tests for the static PharmaSUG search site.
 *
 * The tests use the checked-in data, start a temporary static HTTP server, and
 * block the public translation endpoints so the local glossary fallback is
 * exercised deterministically.
 */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const zlib = require('node:zlib');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TARGET_TITLE = 'SDTMIG v4.0';
const BODY_ONLY_TOKEN = 'eaacptfl';
const EXTERNAL_TRANSLATION_PATTERNS = [
  '**/clients5.google.com/**',
  '**/api.mymemory.translated.net/**',
];

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startServer() {
  const port = await freePort();
  const child = spawn('python3', [
    '-m', 'http.server', String(port), '--bind', '127.0.0.1',
  ], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`static server exited: ${stderr}`);
    try {
      const response = await fetch(`${base}/index.html`);
      if (response.ok) return { child, base };
    } catch {
      // keep polling until the server starts
    }
    await sleep(100);
  }
  child.kill('SIGTERM');
  throw new Error(`static server did not start: ${stderr}`);
}

async function newContext(browser, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ...options,
  });
  for (const pattern of EXTERNAL_TRANSLATION_PATTERNS) {
    await context.route(pattern, (route) => route.abort());
  }
  return context;
}

function watchPage(page, label) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/net::ERR|Failed to load resource/.test(message.text())) {
      errors.push(`console: ${message.text()}`);
    }
  });
  return () => assert.deepEqual(errors, [], `${label}: ${errors.join(' | ')}`);
}

function targetIndex(titles) {
  return titles.findIndex((title) => title.includes(TARGET_TITLE));
}

async function searchTitles(page, base, params) {
  const query = new URLSearchParams(params).toString();
  await page.goto(`${base}/?${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.result-head, .empty', { timeout: 60000 });
  return page.locator('article .titlelink').allInnerTexts();
}

function assertTargetNearTop(titles, maxRank, label) {
  const index = targetIndex(titles);
  assert.ok(index >= 0, `${label}: target paper not found`);
  assert.ok(index < maxRank, `${label}: target rank ${index + 1}, expected top ${maxRank}`);
}

async function testHome(browser, base) {
  const context = await newContext(browser);
  const page = await context.newPage();
  const assertNoErrors = watchPage(page, 'home');

  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('#statsLine')?.textContent.includes('美国年会'),
    null,
    { timeout: 30000 },
  );

  const stats = await page.locator('#statsLine').innerText();
  assert.match(stats, /美国年会 · [\d,]+ 篇（全文 [\d,]+）/);
  assert.match(stats, /中文标题 [\d,]+/);
  assert.match(stats, /官网 PDF 404 \d+ 篇/);
  assert.match(await page.locator('#yearBadge').innerText(), /^2011–/);
  assert.match(await page.locator('#updatedAt').innerText(), /^数据更新：/);

  assert.equal(await page.locator('details.hint-card').evaluate((el) => el.open), false);
  await page.locator('details.hint-card summary').click();
  assert.equal(await page.locator('details.hint-card').evaluate((el) => el.open), true);

  assert.ok(await page.locator('#section option').count() >= 10);
  assert.ok(await page.locator('#tag option').count() >= 10);
  assert.equal(await page.locator('#sort option').count(), 3);

  const manualHref = await page.locator('#manualUpdate').getAttribute('href');
  assert.match(manualHref, /github\.com\/Elaine30329\/pharmasug-search\/issues\/new\?title=/);
  assert.match(manualHref, /%5BUPDATE%5D%20/);

  await page.locator('#checkUpdate').click();
  await page.waitForFunction(
    () => document.querySelector('#updateStatus')?.textContent.includes('已是最新'),
    null,
    { timeout: 15000 },
  );

  // A different version.latest response must reload the page.
  await context.route('**/data/version.json*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      version: `browser-test-${Date.now()}`,
      generated: '2026-12-28T00:00:00Z',
    }),
  }));
  const navigated = page.waitForEvent('framenavigated', { timeout: 15000 });
  await page.locator('#checkUpdate').click();
  await navigated;
  await page.waitForFunction(
    () => document.querySelector('#statsLine')?.textContent.includes('美国年会'),
    null,
    { timeout: 30000 },
  );

  assertNoErrors();
  console.log('ok - home, filters, update button');
  await context.close();
}

async function testSearch(browser, base) {
  const context = await newContext(browser);
  const page = await context.newPage();
  const assertNoErrors = watchPage(page, 'search');

  let titles = await searchTitles(page, base, { q: 'SDTM4.0你准备好了吗' });
  assertTargetNearTop(titles, 2, 'Chinese version query');
  const fallbackNote = await page.locator('#searchNote').innerText();
  assert.match(fallbackNote, /外部翻译不可用/);
  assert.match(fallbackNote, /SDTM4\.0/);
  assert.match(fallbackNote, /检索词 sdtm4, sdtm, ready, 4\.0/);

  const requested = [
    ['SDTM4.0', 3],
    ['SDTM 4.0', 3],
    ['SDTMIG 4.0', 3],
    ['DS-265', 1],
    ['DS265', 1],
    ['Are You Ready For It', 5],
    ['你准备好了吗', 5],
  ];
  for (const [q, maxRank] of requested) {
    titles = await searchTitles(page, base, { q });
    assertTargetNearTop(titles, maxRank, `query ${q}`);
  }

  titles = await searchTitles(page, base, { q: 'SDTM4.0', section: 'standards' });
  assertTargetNearTop(titles, 2, 'section standards');
  titles = await searchTitles(page, base, { q: 'SDTM4.0', section: 'programming' });
  assert.equal(targetIndex(titles), -1, 'section programming should exclude the standards paper');

  titles = await searchTitles(page, base, { q: 'SDTM4.0', tag: 'sdtm' });
  assertTargetNearTop(titles, 2, 'tag sdtm');
  titles = await searchTitles(page, base, { q: 'SDTM4.0', tag: 'sas' });
  assert.equal(targetIndex(titles), -1, 'tag sas should exclude the SDTM paper');

  await searchTitles(page, base, { q: 'SDTM', sort: 'newest' });
  const metas = await page.locator('article .meta').allInnerTexts();
  const years = metas.map((meta) => Number((meta.match(/^(\d{4})/) || [])[1]));
  assert.ok(years.length > 1 && years.every((year) => year >= 2011), 'newest sort should expose years');
  assert.ok(years.every((year, index) => index === 0 || year <= years[index - 1]),
    `newest sort years are not descending: ${years.slice(0, 8).join(', ')}`);
  assert.match(await page.locator('.result-head').innerText(), /最新优先/);

  await searchTitles(page, base, { year: '2012' });
  const browseMetas = await page.locator('article .meta').allInnerTexts();
  assert.ok(browseMetas.length > 0);
  assert.ok(browseMetas.every((meta) => meta.startsWith('2012 ')),
    'year browse should only show 2012 papers');

  await searchTitles(page, base, { section: 'standards', tag: 'sdtm', sort: 'newest' });
  assert.equal(await page.locator('#section').inputValue(), 'standards');
  assert.equal(await page.locator('#tag').inputValue(), 'sdtm');
  assert.equal(await page.locator('#sort').inputValue(), 'newest');
  assert.ok((await page.locator('article').count()) > 0);

  await page.goto(`${base}/?code=DS-265`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.paper h1', { timeout: 30000 });
  assert.match(await page.locator('.paper h1').innerText(), /SDTMIG v4\.0/);

  assertNoErrors();
  console.log('ok - search ranking, code links, filters, sort, browse');
  await context.close();
}

async function testDetail(browser, base) {
  const context = await newContext(browser, {
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  const assertNoErrors = watchPage(page, 'detail');

  await page.goto(`${base}/?paper=2949&year=2026&q=SDTM4.0`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.paper h1', { timeout: 30000 });
  assert.match(await page.locator('.paper h1').innerText(), /SDTMIG v4\.0/);
  await page.waitForSelector('#fulltextBox .fullbox', { timeout: 30000 });
  const detailOrder = await page.evaluate(() =>
    [...document.querySelectorAll('#fulltextBox,#relatedBox')].map((el) => el.id));
  assert.deepEqual(detailOrder, ['fulltextBox', 'relatedBox'], 'full text should precede related papers');
  assert.ok(await page.locator('#relatedBox .related li').count() > 0);
  const backHref = await page.locator('a.backlink').getAttribute('href');
  assert.match(backHref, /q=SDTM4\.0/);
  assert.match(backHref, /year=2026/);

  await page.locator('#copyBib').click();
  await page.waitForFunction(
    () => document.querySelector('#bibStatus')?.textContent.includes('已复制'),
    null,
    { timeout: 10000 },
  );
  const bib = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(bib, /^@inproceedings\{pharmasug2026DS265,/);
  assert.match(bib, /title = \{SDTMIG v4\.0:/);

  await page.goto(`${base}/?q=DS-265`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('article .readlink', { timeout: 30000 });
  const targetCard = page.locator('article').filter({ hasText: TARGET_TITLE }).first();
  const readHref = await targetCard.locator('.readlink').getAttribute('href');
  assert.match(readHref, /#fulltext$/);
  await targetCard.locator('.readlink').click();
  await page.waitForSelector('.paper h1', { timeout: 30000 });
  await page.waitForSelector('#fulltextBox .fullbox', { timeout: 30000 });
  const fullTop = await page.locator('#fulltextBox').evaluate((el) =>
    el.getBoundingClientRect().top);
  assert.ok(fullTop >= 0 && fullTop < 300,
    `read-link should scroll to full text, got top=${fullTop}`);

  const data = JSON.parse(
    zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data', 'papers.json.gz'))).toString('utf8'),
  );
  const noText = data.papers.find((paper) => paper.pdf_status === 'no_text');
  if (noText) {
    await page.goto(`${base}/?paper=${noText.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.paper h1', { timeout: 30000 });
    assert.match(await page.locator('.paper .flags').innerText(), /无全文文本/);
  }
  const missing = data.papers.find((paper) => paper.pdf_status === 'missing_pdf');
  if (missing) {
    await page.goto(`${base}/?paper=${missing.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.paper h1', { timeout: 30000 });
    assert.match(await page.locator('.paper .flags').innerText(), /官网 PDF 404/);
  }

  assertNoErrors();
  console.log('ok - detail, related papers, BibTeX, PDF status flags');
  await context.close();
}

async function testDeepSearch(browser, base) {
  let context = await newContext(browser);
  let page = await context.newPage();
  let assertNoErrors = watchPage(page, 'deep cache');
  let bodyRequests = 0;
  await context.route('**/data/bodies/**', async (route) => {
    bodyRequests += 1;
    await sleep(120);
    await route.continue();
  });

  await page.goto(
    `${base}/?q=${encodeURIComponent(BODY_ONLY_TOKEN)}&deep=1`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForSelector('#deepProgressText', { timeout: 15000 });
  await page.waitForFunction(
    () => /已扫描 [1-9]/.test(document.querySelector('#deepProgressText')?.textContent || ''),
    null,
    { timeout: 20000 },
  );
  await page.waitForFunction(
    (title) => [...document.querySelectorAll('article .titlelink')]
      .some((link) => link.textContent.includes(title)),
    TARGET_TITLE,
    { timeout: 60000 },
  );
  await page.waitForFunction(() => !document.querySelector('#deepCancel'), null, { timeout: 60000 });
  await sleep(250);
  assert.match(await page.locator('#searchNote').innerText(), /正文命中/);
  assert.ok(bodyRequests > 0);

  const keys = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('pharmasug-data');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('bodies')) return resolve([]);
      const query = db.transaction('bodies', 'readonly').objectStore('bodies').getAllKeys();
      query.onsuccess = () => resolve(query.result.map(String));
      query.onerror = () => reject(query.error);
    };
  }));
  assert.equal(keys.length, bodyRequests, 'IndexedDB should hold every fetched year shard');

  bodyRequests = 0;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    (title) => [...document.querySelectorAll('article .titlelink')]
      .some((link) => link.textContent.includes(title)),
    TARGET_TITLE,
    { timeout: 60000 },
  );
  await page.waitForFunction(() => !document.querySelector('#deepCancel'), null, { timeout: 60000 });
  await sleep(250);
  assert.equal(bodyRequests, 0, 'a reloaded search should read body shards from IndexedDB');
  assertNoErrors();
  await context.close();

  context = await newContext(browser);
  page = await context.newPage();
  assertNoErrors = watchPage(page, 'deep cancel');
  await context.route('**/data/bodies/**', async (route) => {
    await sleep(500);
    await route.continue();
  });
  await page.goto(
    `${base}/?q=${encodeURIComponent(BODY_ONLY_TOKEN)}&deep=1`,
    { waitUntil: 'domcontentloaded' },
  );
  await page.waitForSelector('#deepCancel', { timeout: 15000 });
  await page.locator('#deepCancel').click();
  await page.waitForFunction(
    () => document.querySelector('#searchNote')?.textContent.includes('已取消全文深搜'),
    null,
    { timeout: 30000 },
  );
  assert.equal((await page.locator('#progress').innerText()).trim(), '');
  assertNoErrors();
  await context.close();

  console.log('ok - deep search, progress, IndexedDB cache, cancellation');
}

async function main() {
  let server = null;
  let browser = null;
  try {
    server = await startServer();
    browser = await chromium.launch({
      headless: true,
      args: ['--disable-dev-shm-usage'],
    });
    await testHome(browser, server.base);
    await testSearch(browser, server.base);
    await testDetail(browser, server.base);
    await testDeepSearch(browser, server.base);
    console.log('browser tests passed');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) server.child.kill('SIGTERM');
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
