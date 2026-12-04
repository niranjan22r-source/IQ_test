#!/usr/bin/env node
/* ============================================================================
 * Cortexa AI layer validation — mocks the provider so no API key is needed.
 *   node tests/ai.test.js
 * ==========================================================================*/
const path = require('path');
const AI = require(path.join(__dirname, '..', 'assets', 'js', 'ai.js'));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

/* --------------------------- provider mock ------------------------------- */
let captured = null;
let reply = { choices: [{ message: { content: '### Mock reply\n- point one' } }] };
globalThis.fetch = function (url, init) {
  captured = { url: url, init: init, body: JSON.parse(init.body) };
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(reply),
    text: () => Promise.resolve('')
  });
};

/* ------------------------------ fake report ------------------------------ */
const report = {
  theta: 0.35, se: 0.28, semIq: 4.2, iq: 105, ci: [97, 113], percentile: 63,
  nItems: 30, answered: 30, correct: 20, incorrect: 8, unanswered: 2, accuracy: 0.667,
  alpha: 0.84,
  domains: [
    { key: 'N', correct: 4, total: 5, pct: 0.8, theta: 0.6, iq: 109, se: 0.4, meanRtMs: 42000, alpha: 0.7, loading: 0.62 },
    { key: 'L', correct: 4, total: 5, pct: 0.8, theta: 0.5, iq: 108, se: 0.4, meanRtMs: 38000, alpha: 0.7, loading: 0.55 },
    { key: 'V', correct: 3, total: 5, pct: 0.6, theta: 0.1, iq: 102, se: 0.5, meanRtMs: 30000, alpha: 0.6, loading: 0.4 },
    { key: 'S', correct: 3, total: 5, pct: 0.6, theta: 0, iq: 100, se: 0.5, meanRtMs: 51000, alpha: 0.6, loading: 0.3 },
    { key: 'P', correct: 2, total: 5, pct: 0.4, theta: -0.4, iq: 94, se: 0.6, meanRtMs: 26000, alpha: 0.5, loading: 0.2 },
    { key: 'M', correct: 1, total: 5, pct: 0.2, theta: -0.9, iq: 86, se: 0.7, meanRtMs: 47000, alpha: 0.4, loading: 0.05 }
  ],
  engagement: { index: 82, medianRtMs: 33000, fastestRtMs: 4000, straightline: false, rushed: false, flags: [] },
  confidence: { label: 'Moderate', note: 'Reasonable precision.' }
};
const meta = {
  N: { name: 'Numerical Reasoning', icon: '🔢', desc: 'sequences', train: 'drill difference tables' },
  L: { name: 'Logical Reasoning', icon: '🧩', desc: 'deduction', train: 'practise set relations' },
  V: { name: 'Verbal Reasoning', icon: '💬', desc: 'analogies', train: 'learn word roots' },
  S: { name: 'Spatial Reasoning', icon: '🧊', desc: 'rotation', train: 'draw cube sketches' },
  P: { name: 'Pattern Recognition', icon: '🔷', desc: 'structure', train: 'interleaved series' },
  M: { name: 'Quantitative Reasoning', icon: '➗', desc: 'applied maths', train: 'percentage chains' }
};
const missed = [{
  id: 'P01', domain: 'P', tier: 3, q: 'Which symbol completes the series?', options: ['a', 'b', 'c', 'd'], key: 2,
  why: 'The unit repeats every three.', chosenText: 'b', correctText: 'c', b: 1.0, a: 1.5
}];

console.log('\nCortexa AI layer validation\n' + '='.repeat(46));

/* ------------------------------ config ----------------------------------- */
console.log('\n[configuration]');
AI.setConfig({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: 'sk-test-123' });
check('config stored', AI.getConfig().model === 'gpt-4o-mini');
check('configured when key present', AI.isConfigured() === true);
AI.setConfig({ key: '' });
check('not configured without key', AI.isConfigured() === false);

/* ------------------------- offline insight engine ------------------------- */
console.log('\n[offline insight engine]');
const offline = AI.offlineInsight(report, meta);
check('produces a full debrief', offline.length > 900, 'length ' + offline.length);
check('cites the actual index', offline.includes('105'));
check('cites the actual interval', offline.includes('97–113'));
check('cites the actual percentile', offline.includes('63th'));
check('names the strongest domain', offline.includes('Numerical Reasoning'));
check('names the weakest domain', offline.includes('Quantitative Reasoning'));
check('includes a training plan', /4-week training plan/i.test(offline));
check('includes caveats', /caveat/i.test(offline));

/* ----------------------------- markdown ---------------------------------- */
console.log('\n[markdown renderer]');
const html = AI.mdToHtml(offline);
check('headings rendered', /<h4>What your score means<\/h4>/.test(html));
check('bold rendered', /<strong>105<\/strong>/.test(html));
check('bullet list rendered', /<ul><li>/.test(html));
check('numbered list rendered', /<ol><li>/.test(html));
check('blockquote rendered', /<blockquote>/.test(html));
check('no raw markdown left', !/^\s*#{2,}/m.test(html));
check('script tags escaped', !/<script/i.test(AI.mdToHtml('<script>alert(1)</script>')));

/* --------------------------- provider requests --------------------------- */
(async function () {
  console.log('\n[provider: openai-compatible]');
  AI.setConfig({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: 'sk-test-123' });
  const res = await AI.debrief(report, meta, missed);
  check('debrief returns provider text', res.text.includes('Mock reply'));
  check('debrief is flagged as AI output', res.source === 'ai');
  check('correct endpoint used', captured.url === 'https://api.openai.com/v1/chat/completions', captured.url);
  check('bearer token sent', captured.init.headers.Authorization === 'Bearer sk-test-123');
  check('model sent', captured.body.model === 'gpt-4o-mini');
  check('system prompt present', captured.body.messages[0].role === 'system');
  check('report context sent', captured.body.messages[1].content.includes('105') && captured.body.messages[1].content.includes('Numerical Reasoning'));
  check('missed item context sent', captured.body.messages[1].content.includes('The unit repeats every three.'));

  console.log('\n[provider: anthropic]');
  AI.setConfig({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4', key: 'ak-test' });
  reply = { content: [{ type: 'text', text: 'anthropic reply' }] };
  const res2 = await AI.debrief(report, meta, missed);
  check('anthropic reply parsed', res2.text === 'anthropic reply');
  check('anthropic endpoint used', captured.url === 'https://api.anthropic.com/v1/messages', captured.url);
  check('x-api-key header used', captured.init.headers['x-api-key'] === 'ak-test');
  check('anthropic version header', captured.init.headers['anthropic-version'] === '2023-06-01');
  check('system moved to top-level', typeof captured.body.system === 'string' && captured.body.system.length > 50);
  check('messages use content blocks', Array.isArray(captured.body.messages[0].content));

  console.log('\n[provider: local runtime]');
  AI.setConfig({ provider: 'local', baseUrl: 'http://localhost:11434', model: 'llama3.1', key: '' });
  check('local provider counts as configured', AI.isConfigured() === true);
  reply = { choices: [{ message: { content: 'local reply' } }] };
  const res3 = await AI.debrief(report, meta, missed);
  check('local endpoint used', captured.url === 'http://localhost:11434/v1/chat/completions', captured.url);
  check('local reply parsed', res3.text === 'local reply');

  console.log('\n[error handling]');
  AI.setConfig({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: 'sk-test-123' });
  globalThis.fetch = () => Promise.resolve({
    ok: false, status: 401,
    json: () => Promise.resolve({ error: { message: 'Invalid API key' } }),
    text: () => Promise.resolve('{"error":{"message":"Invalid API key"}}')
  });
  let threw = false;
  try { await AI.chat([{ role: 'user', content: 'hi' }]); } catch (e) {
    threw = /Invalid API key/.test(e.message);
  }
  check('provider errors surface the message', threw);

  AI.setConfig({ key: '' });
  const off = await AI.debrief(report, meta, missed);
  check('falls back to the offline engine without a key', off.source === 'offline' && off.text.length > 900);

  console.log('\n' + '='.repeat(46));
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
