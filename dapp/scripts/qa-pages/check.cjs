#!/usr/bin/env node
'use strict';

// PLAYWRIGHT_PATH=/path/to/playwright CHROME_PATH=/path/to/chrome \
//   node scripts/qa-pages/check.cjs http://127.0.0.1:8080/CKBoost/
// Uses a fresh, extension-free browser. No saved wallet or local app session.
const assert = require('node:assert/strict');
const target = new URL(process.argv[2] || 'https://happysonnydev.github.io/CKBoost/');
assert(!target.username && !target.password && !target.search && !target.hash &&
  target.pathname === '/CKBoost/' && (target.origin === 'https://happysonnydev.github.io' ||
    (target.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname))),
  'Expected the GitHub Pages or loopback /CKBoost/ preview root');

const { chromium } = require(process.env.PLAYWRIGHT_PATH || process.env.PLAYWRIGHT_MODULE || 'playwright');
const executablePath = process.env.CHROME_PATH || process.env.CHROMIUM_PATH || process.env.CHROMIUM_EXECUTABLE_PATH;
const endpoints = new Set(['https://testnet.ckbapp.dev/', 'https://testnet.ckb.dev/']);
const reads = new Set([
  'get_cells', 'get_cells_capacity', 'get_transactions', 'get_transaction', 'get_live_cell',
  'get_block', 'get_block_by_number', 'get_block_hash', 'get_header', 'get_header_by_number',
  'get_tip_header', 'get_tip_block_number', 'get_indexer_tip', 'get_blockchain_info',
]);
const legacy = /077a64a38a313aa4c11aea53356b2448d6098afdc22c7955dffb963abcec2c4f|73bd77dcbe8bc89dccdfb400d9d032d9561b2eecb322cf948d414951a53ff9c1/i;
const qaProtocolArgs = '0x53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462';
const report = { target: target.href, checks: {}, rpc: {}, qaReads: 0, blocked: [], errors: [] };

function permitted(request) {
  const url = new URL(request.url());
  if (url.origin === target.origin && url.pathname.startsWith(target.pathname)) {
    return ['GET', 'HEAD'].includes(request.method());
  }
  if (!endpoints.has(url.href)) return false;
  if (request.method() === 'OPTIONS') return true;
  if (request.method() !== 'POST') return false;
  let payload;
  try { payload = JSON.parse(request.postData()); } catch { return false; }
  const calls = Array.isArray(payload) ? payload : [payload];
  if (!calls.length || legacy.test(JSON.stringify(calls)) ||
      !calls.every(call => call?.jsonrpc === '2.0' && reads.has(call.method))) return false;
  for (const { method, params } of calls) {
    report.rpc[method] = (report.rpc[method] || 0) + 1;
    if (method === 'get_cells' && params?.[0]?.script?.args === qaProtocolArgs) report.qaReads++;
  }
  return true;
}

async function guard(context) {
  await context.routeWebSocket(/.*/, socket => {
    report.blocked.push('WebSocket ' + new URL(socket.url()).origin);
    return socket.close();
  });
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const label = req.method() + ' ' + url.origin + (url.origin === target.origin ? url.pathname : '');
    if (!permitted(req)) {
      report.blocked.push(label);
      return route.abort('blockedbyclient');
    }
    // Use the browser's network settings for the site, including proxy/PAC
    // resolution. Keep independent redirect checks on every RPC.
    if (url.origin === target.origin) return route.continue();
    try {
      const response = await route.fetch({ maxRedirects: 0 });
      if (response.status() >= 300 && response.status() < 400) {
        report.blocked.push('Redirect ' + label);
        return route.abort('blockedbyclient');
      }
      await route.fulfill({ response });
    } catch {
      if (!req.failure()) {
        await route.abort('failed').catch(() => {});
      }
    }
  });
  context.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === target.origin && response.status() >= 400) {
      report.errors.push(response.status() + ' GET ' + url.pathname);
    }
  });
  context.on('page', page => {
    page.on('pageerror', err => report.errors.push('Runtime ' + err.message.slice(0, 300)));
    page.on('console', msg => {
      if (msg.type() === 'error') report.errors.push('Console ' + msg.text().slice(0, 300));
    });
  });
}

async function home(page, mobile) {
  await page.goto(target.href, { waitUntil: 'domcontentloaded' });
  const cards = page.locator('article[data-campaign-status]:visible');
  const first = cards.first();
  await first.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const title = (await first.locator('h3').innerText()).trim();
  assert(title, 'Missing campaign title');
  if (mobile) {
    const { width, scroll } = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    }));
    assert.equal(width, 390, 'Missing mobile viewport');
    assert(scroll <= width, 'Horizontal overflow on mobile: ' + scroll + 'px');
    return { width, scroll, campaigns: await cards.count() };
  }
  await page.getByRole('button', { name: /QA · Read only/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Got it' }).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  const box = await first.boundingBox();
  assert(box && box.y < page.viewportSize().height && box.y + box.height > 0, 'No campaign in the first viewport');
  assert(report.qaReads > 0, 'No Testnet protocol lookup for the independent QA configuration');
  return { campaigns: await cards.count(), title };
}

async function quests(page) {
  await page.locator('article[data-campaign-status]:visible').first().getByRole('link').first().click();
  await page.getByRole('heading', { level: 1, name: report.checks.home.title, exact: true }).waitFor();
  await page.getByRole('button', { name: /^Quests\b/i }).click();
  const quests = page.locator('article button[aria-controls^="quest-"]:visible');
  await quests.first().waitFor();
  return { quests: await quests.count() };
}

async function table(page, name, label, column) {
  await page.getByRole('link', { name, exact: true }).first().click();
  const rows = page.getByRole('table', { name: label }).getByRole('row').filter({ has: page.getByRole('cell') });
  const field = rows.first().getByRole('cell').nth(column);
  const cell = name === 'Tipping' ? field.getByRole('link') : field;
  await cell.waitFor({ timeout: name === 'Leaderboard' ? 120_000 : 45_000 });
  const sample = (await cell.innerText()).trim();
  assert(name === 'Leaderboard' ? /\d/.test(sample) : sample.length > 0, name + ' missing data');
  return { rows: await rows.count(), sample: sample.slice(0, 100) };
}

async function contributor(page) {
  await page.locator('a[href*="contributors"]').first().click();
  await page.getByText('Total points', {exact:true}).first().waitFor();
  await page.getByText('Rewards', {exact:true}).first().click();
  await page.waitForTimeout(5000);
  const text = await page.locator('main').innerText();
  assert(!/Retry Rewards|could not be loaded|couldn.t load|failed to load|preview accepts only/i.test(text), 'Profile rewards unavailable');
  return { profile:true, rewardsTab:true };
}

async function run() {
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    for (const mobile of [false, true]) {
      const context = await browser.newContext({ serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile,
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      await guard(context);
      const page = await context.newPage();
      page.setDefaultTimeout(45_000);
      const checks = mobile ? { mobile: () => home(page, true) } : {
        home: () => home(page, false),
        quests: () => quests(page),
        leaderboard: () => table(page, 'Leaderboard', /rankings/i, 4),
        tipping: () => table(page, 'Tipping', /tip proposals/i, 1),
        contributor: () => contributor(page),
      };
      for (const [name, check] of Object.entries(checks)) {
        try { report.checks[name] = await check(); }
        catch (error) {
          report.errors.push(name + ': ' + error.message.slice(0, 350));
          report.checks[name] = { alerts: await page.getByRole('alert').allInnerTexts().catch(() => []) };
          if (name === 'home') break;
        }
      }
      await context.close();
    }
  } finally { await browser.close(); }
}

run().catch(error => report.errors.push(error.message)).finally(() => {
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length || report.blocked.length) process.exitCode = 1;
});
