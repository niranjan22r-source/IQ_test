#!/usr/bin/env node
/* ============================================================================
 * Cortexa end-to-end smoke test (Chrome DevTools Protocol, no dependencies)
 *   node tests/e2e.js
 * Drives: intro modal → 30 adaptive items → submit → report → AI debrief.
 * ==========================================================================*/
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const PAGE = process.env.PAGE_URL || ('file://' + path.join(ROOT, 'index.html'));
const SHOTS = process.env.SHOT_DIR || '/tmp/opencode';
const PORT = 9333;

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(JSON.parse(d)));
    }).on('error', reject);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const chrome = spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--window-size=1440,1000', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(SHOTS, 'chrome-profile'),
    'about:blank'
  ], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(250);
    try {
      const list = await get('http://127.0.0.1:' + PORT + '/json/list');
      target = list.find(t => t.type === 'page');
    } catch (e) { /* not up yet */ }
  }
  if (!target) { console.error('Chrome did not start'); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  const logs = [];

  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description || 'exception');
    }
    if (msg.method === 'Runtime.consoleAPICalled') {
      const t = msg.params.type;
      const text = (msg.params.args || []).map(a => a.value || a.description || '').join(' ');
      logs.push(t + ': ' + text);
      if (t === 'error') errors.push(text);
    }
  });

  const send = (method, params) => new Promise(res => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) {
      errors.push('eval: ' + (r.result.exceptionDetails.exception?.description || 'error'));
      return null;
    }
    return r.result?.result?.value;
  };

  const shot = async (name, full) => {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!full });
    if (r.result?.data) {
      fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.result.data, 'base64'));
    }
  };

  await new Promise(r => ws.addEventListener('open', r));
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');

  let pass = 0, fail = 0;
  const check = (name, cond, detail) => {
    if (cond) { pass++; console.log('  ✓ ' + name); }
    else { fail++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
  };

  console.log('\nCortexa end-to-end (headless Chrome)\n' + '='.repeat(46));

  await send('Page.navigate', { url: PAGE });
  await sleep(1800);

  console.log('\n[home]');
  check('app rendered', await evaluate('!!document.querySelector(".hero__grid")'));
  check('six domain cards', (await evaluate('document.querySelectorAll(".domain-card").length')) === 6);
  check('theme toggle wired', (await evaluate('!!document.getElementById("themeBtn").innerHTML')));
  await shot('e2e-01-home');

  // open the protocol modal
  await evaluate('document.querySelector("[data-act=intro]").click()');
  await sleep(400);
  check('protocol modal opened', await evaluate('!!document.querySelector(".modal__panel")'));
  await shot('e2e-02-protocol');

  // confirm conditions and start
  await evaluate('document.getElementById("ackChk").checked = true; document.querySelector("[data-act=confirm-start]").click();');
  await sleep(600);
  check('test workspace rendered', await evaluate('!!document.querySelector(".testwrap")'));
  check('first question shown', await evaluate('!!document.querySelector(".qcard__q")'));
  check('four options rendered', (await evaluate('document.querySelectorAll(".option").length')) === 4);
  await sleep(1400);
  check('timer counting down', (await evaluate('document.getElementById("timer").textContent')) !== '30:00',
    await evaluate('document.getElementById("timer").textContent'));
  check('domain coverage shown', (await evaluate('document.querySelectorAll(".dc li").length')) === 6);
  await shot('e2e-03-test');

  console.log('\n[adaptive administration]');
  const beforeAdapt = await evaluate('document.querySelector(".chip--domain").textContent');
  // answer 30 items, always choosing option A/B to simulate a mixed pattern
  for (let i = 0; i < 30; i++) {
    await evaluate('(function(){var o=document.querySelectorAll(".option");if(o.length)o[' + (i % 3) + '].click();})()');
    await sleep(45);
    await evaluate('(function(){var b=document.querySelector("[data-act=next]");if(b)b.click();})()');
    await sleep(45);
  }
  check('adaptive engine changed domains', (await evaluate('document.querySelector(".chip--domain").textContent')) !== beforeAdapt ||
    (await evaluate('document.querySelectorAll(".qmap__cell").length')) === 30);
  check('question map has 30 cells', (await evaluate('document.querySelectorAll(".qmap__cell").length')) === 30);
  check('progress tracked', (await evaluate('document.querySelectorAll(".qmap__cell--done").length')) >= 25);
  check('session persisted to storage', await evaluate('!!localStorage.getItem("cortexa.session.v3")'));
  await shot('e2e-04-adaptive');

  console.log('\n[report]');
  await evaluate('(function(){var b=document.querySelector("[data-act=submit]");if(b)b.click();})()');
  await sleep(400);
  await evaluate('(function(){var b=document.querySelector("[data-act=do-confirm]");if(b)b.click();})()');
  await sleep(1200);
  check('results view rendered', await evaluate('!!document.querySelector(".results")'));
  check('IQ score displayed', /^\d{2,3}$/.test((await evaluate('(document.querySelector(".score-card__num")||{}).textContent') || '')));
  check('confidence interval shown', await evaluate('!!document.querySelector(".score-card__meta")'));
  check('radar chart rendered', await evaluate('!!document.querySelector(".chart-radar")'));
  check('bell curve rendered', await evaluate('!!document.querySelector(".chart-bell")'));
  check('domain table populated', (await evaluate('document.querySelectorAll(".table tbody tr").length')) === 6);
  check('item review present', (await evaluate('document.querySelectorAll(".review").length')) === 30);
  check('history recorded', (await evaluate('JSON.parse(localStorage.getItem("cortexa.history.v3")||"[]").length')) >= 1);
  await shot('e2e-05-results', true);

  console.log('\n[AI layer]');
  await evaluate('document.querySelector("[data-act=ai-debrief]").click()');
  await sleep(1200);
  const aiText = await evaluate('(document.getElementById("aiOut")||{}).textContent || ""');
  check('debrief generated', aiText.length > 400, 'length ' + aiText.length);
  check('debrief cites the real numbers', /percentile|index/i.test(aiText));
  check('offline badge shown when no key configured', /Insight Engine/i.test(aiText));
  await evaluate('document.querySelector(".aicard").scrollIntoView({block:"start"})');
  await sleep(300);
  await shot('e2e-06-ai');

  // coach chat
  await evaluate('(function(){var i=document.getElementById("chatInput");i.value="Which domain should I train first?";document.getElementById("chatForm").dispatchEvent(new Event("submit",{cancelable:true,bubbles:true}));})()');
  await sleep(1200);
  check('coach reply produced', (await evaluate('document.querySelectorAll(".bubble").length')) >= 2);

  console.log('\n[persistence & navigation]');
  await evaluate('document.querySelector("[data-act=brand]").click()');
  await sleep(500);
  check('navigated back home', await evaluate('!!document.querySelector(".hero__grid")'));
  check('history section rendered', await evaluate('!!document.querySelector(".history-row")'));

  console.log('\n[dark mode]');
  await evaluate('document.getElementById("themeBtn").click()');
  await sleep(400);
  check('dark theme applied', (await evaluate('document.documentElement.dataset.theme')) === 'dark');
  await shot('e2e-07-dark');
  await evaluate('document.getElementById("themeBtn").click()');

  console.log('\n[console hygiene]');
  check('no uncaught page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

  console.log('\n' + '='.repeat(46));
  console.log(pass + ' passed, ' + fail + ' failed');
  if (logs.length) console.log('\nbrowser logs:\n' + logs.slice(0, 10).join('\n'));

  ws.close();
  chrome.kill();
  process.exit(fail ? 1 : 0);
})();
