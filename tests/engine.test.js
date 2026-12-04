#!/usr/bin/env node
/* ============================================================================
 * Cortexa engine validation
 *   node tests/engine.test.js
 *
 * Simulates testees with a known latent ability and checks that the engine
 * recovers it within the reported confidence interval — i.e. that the score
 * is calibrated, not decorative.
 * ==========================================================================*/
const path = require('path');
const DATA = require(path.join(__dirname, '..', 'assets', 'js', 'data.js'));
const ENGINE = require(path.join(__dirname, '..', 'assets', 'js', 'engine.js'));

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

/* deterministic RNG so results are reproducible */
let seed = 20260113;
function rnd() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}

/** Simulate a testee of latent ability theta answering an item. */
function responds(theta, item) {
  const p = ENGINE.probCorrect(item, theta);
  return rnd() < p;
}

console.log('\nCortexa engine validation\n' + '='.repeat(46));

/* ---------------------------- 1. item bank ------------------------------- */
console.log('\n[bank]');
check('90 items in the bank', DATA.items.length === 90, 'got ' + DATA.items.length);
check('6 domains x 15 items', DATA.domainKeys.every(k => DATA.itemsByDomain[k].length === 15));
check('every item has 4 options', DATA.items.every(i => i.options.length === 4));
check('every key is in range', DATA.items.every(i => i.key >= 0 && i.key < 4));
check('every item has an explanation', DATA.items.every(i => i.why && i.why.length > 20));
check('difficulty spans the ability range', (() => {
  const bs = DATA.items.map(i => i.b);
  return Math.min.apply(null, bs) < -1.2 && Math.max.apply(null, bs) > 1.2;
})());
check('no duplicate question text', (() => {
  const seen = new Set();
  for (const i of DATA.items) {
    const k = i.q.trim().toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
})());
check('no duplicate option sets within an item', DATA.items.every(i => new Set(i.options).size === 4));

/* ---------------------- 2. ability recovery test -------------------------- */
console.log('\n[ability recovery]');
const TARGETS = [-1.5, -0.8, 0, 0.8, 1.5];
TARGETS.forEach(target => {
  const trueIq = 100 + 15 * target;
  const errors = [];
  let inInterval = 0;
  const TRIALS = 40;

  for (let trial = 0; trial < TRIALS; trial++) {
    // fresh 30-item adaptive session
    const used = {}, counts = {};
    const presented = [];
    const responses = [];
    let theta = 0;

    for (let n = 0; n < 30; n++) {
      const item = ENGINE.selectNextItem({
        pool: DATA.items, usedIds: used, theta: theta, counts: counts, quota: 5
      });
      if (!item) break;
      presented.push(item);
      used[item.id] = true;
      counts[item.domain] = (counts[item.domain] || 0) + 1;

      const correct = responds(target, item);
      responses.push({ item: item, chosen: correct ? item.key : (item.key + 1) % 4, correct: correct, rtMs: 8000, answered: true });

      theta = ENGINE.estimateAbility(
        responses.map(r => r.item),
        responses.map(r => r.correct ? 1 : 0)
      ).theta;
    }

    const report = ENGINE.buildReport(responses, { elapsedMs: 30 * 60 * 1000 });
    errors.push(report.iq - trueIq);
    if (report.iq >= report.ci[0] && report.iq <= report.ci[1]) inInterval++;
  }

  const mae = errors.reduce((a, b) => a + Math.abs(b), 0) / errors.length;
  const bias = errors.reduce((a, b) => a + b, 0) / errors.length;
  const cover = (inInterval / TRIALS * 100).toFixed(0);

  check('θ=' + target.toFixed(1) + ' → IQ recovered (MAE ' + mae.toFixed(1) + ', bias ' + bias.toFixed(1) + ')',
    mae < 9, 'MAE ' + mae.toFixed(1));
  check('θ=' + target.toFixed(1) + ' → 95% interval coverage ≥ 80% (' + cover + '%)',
    inInterval / TRIALS >= 0.8, cover + '%');
});

/* ---------------------- 3. adaptive targeting ----------------------------- */
console.log('\n[adaptive targeting]');
(function () {
  const used = {}, counts = {};
  const presented = [];
  const responses = [];
  let theta = 0;
  for (let n = 0; n < 30; n++) {
    const item = ENGINE.selectNextItem({ pool: DATA.items, usedIds: used, theta: theta, counts: counts, quota: 5 });
    presented.push(item); used[item.id] = true; counts[item.domain] = (counts[item.domain] || 0) + 1;
    const correct = responds(1.2, item);
    responses.push({ item: item, chosen: item.key, correct: correct, rtMs: 6000, answered: true });
    theta = ENGINE.estimateAbility(responses.map(r => r.item), responses.map(r => r.correct ? 1 : 0)).theta;
  }
  const meanB = presented.reduce((a, i) => a + i.b, 0) / presented.length;
  const meanAll = DATA.items.reduce((a, i) => a + i.b, 0) / DATA.items.length;
  check('strong testee receives harder items than the bank average (b ' + meanB.toFixed(2) + ' vs ' + meanAll.toFixed(2) + ')',
    meanB > meanAll);
  const perDomain = Object.keys(counts);
  check('domain quotas respected (5 per domain)', perDomain.every(k => counts[k] === 5), JSON.stringify(counts));
  check('no item administered twice', new Set(presented.map(i => i.id)).size === presented.length);
})();

/* ---------------------- 4. report integrity ------------------------------- */
console.log('\n[report]');
(function () {
  const sample = [];
  DATA.domainKeys.forEach(k => {
    (DATA.itemsByDomain[k] || []).slice(0, 5).forEach(item => sample.push(item));
  });
  const responses = sample.map((item, i) => ({
    item: item,
    chosen: item.key,
    correct: rnd() < 0.7,              // realistic, imperfect performance
    rtMs: 4000 + i * 300,
    answered: true
  }));
  const r = ENGINE.buildReport(responses, { elapsedMs: 900000 });
  check('IQ within the published scale', r.iq >= 55 && r.iq <= 145);
  check('percentile in 1..99', r.percentile >= 1 && r.percentile <= 99);
  check('confidence interval contains the estimate', r.ci[0] <= r.iq && r.iq <= r.ci[1]);
  check('CI width is plausible', (r.ci[1] - r.ci[0]) > 3 && (r.ci[1] - r.ci[0]) < 70);
  check('six domain subscores present', r.domains.length === 6);
  check('domain loadings within [-1,1]', r.domains.every(d => d.loading >= -1 && d.loading <= 1));
  check('reliability reported', r.alpha > 0 && r.alpha <= 1);
  check('unanswered count computed', r.unanswered === 0 && r.answered === 30);
  check('information curve produced', r.infoCurve.length > 10);
})();

/* ---------------------- 5. response-quality flags ------------------------- */
console.log('\n[engagement checks]');
(function () {
  const straight = [];
  for (let i = 0; i < 30; i++) {
    const item = DATA.items[i];
    straight.push({ item: item, chosen: 0, correct: item.key === 0, rtMs: 2500, answered: true });
  }
  const r1 = ENGINE.buildReport(straight, { elapsedMs: 120000 });
  check('straight-lining detected', r1.engagement.straightline === true);
  check('engagement index penalised', r1.engagement.index < 70, 'index ' + r1.engagement.index);

  const rushed = DATA.items.slice(0, 30).map(item => ({
    item: item, chosen: (item.key + 1) % 4, correct: false, rtMs: 1200, answered: true
  }));
  const r2 = ENGINE.buildReport(rushed, { elapsedMs: 60000 });
  check('rushing detected', r2.engagement.rushed === true);
})();

/* ---------------------- 6. maths sanity ----------------------------------- */
console.log('\n[maths]');
check('normalCdf(0) = 0.5', Math.abs(ENGINE.normalCdf(0) - 0.5) < 1e-6);
check('normalCdf(1.96) ≈ 0.975', Math.abs(ENGINE.normalCdf(1.96) - 0.975) < 1e-3);
check('percentile(0) = 50', ENGINE.percentile(0) === 50);
check('percentile(1.645) ≈ 95', Math.abs(ENGINE.percentile(1.645) - 95) <= 1);
check('2PL probability is monotonic in θ', (() => {
  const it = DATA.items[0];
  return ENGINE.probCorrect(it, 0) < ENGINE.probCorrect(it, 1) && ENGINE.probCorrect(it, 1) < ENGINE.probCorrect(it, 2);
})());
check('information peaks near the item difficulty', (() => {
  const it = DATA.items.find(i => i.b > 0);
  return ENGINE.information(it, it.b) >= ENGINE.information(it, it.b + 1.5);
})());

console.log('\n' + '='.repeat(46));
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
