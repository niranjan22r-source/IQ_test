/* ============================================================================
 * Cortexa — Psychometric engine
 * ----------------------------------------------------------------------------
 *  Model            : 2-parameter IRT (2PL)
 *                    P(correct | theta) = 1 / (1 + exp(-a * (theta - b)))
 *  Ability estimate : EAP (Expected A Posteriori) with N(0, 1.5^2) prior
 *  Item selection   : computerised adaptive test — maximum Fisher information
 *                    at the current ability estimate, with per-domain quotas
 *  Reporting        : IQ-style index (100 + 15*theta), standard error of
 *                    measurement, 95% confidence interval, percentile rank,
 *                    domain subscores with general-ability loadings,
 *                    Cronbach's alpha, and response-quality (engagement) checks
 * ==========================================================================*/
(function (root) {
  'use strict';

  var PRIOR_SD = 1.5;
  var GRID_MIN = -4, GRID_MAX = 4, GRID_STEP = 0.05;

  /* ----------------------------- maths helpers --------------------------- */

  function logistic(x) {
    if (x >= 0) return 1 / (1 + Math.exp(-x));
    var e = Math.exp(x);
    return e / (1 + e);
  }

  /** P(correct) for a 2PL item at ability theta. */
  function probCorrect(item, theta) {
    return logistic(item.a * (theta - item.b));
  }

  /** Fisher information contributed by item at theta. */
  function information(item, theta) {
    var p = probCorrect(item, theta);
    return item.a * item.a * p * (1 - p);
  }

  /** Standard normal CDF (accurate to ~1e-7). */
  function normalCdf(z) {
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989422804014327 * Math.exp(-z * z / 2);
    var p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 +
      t * (-1.821255978 + t * 1.330274429))));
    return z > 0 ? 1 - p : p;
  }

  /** Percentile rank for an ability estimate on the standard normal scale. */
  function percentile(theta) {
    return Math.round(normalCdf(theta) * 100);
  }

  function round(v, dp) {
    var f = Math.pow(10, dp === undefined ? 2 : dp);
    return Math.round(v * f) / f;
  }

  /* ------------------------------ ability EAP ---------------------------- */

  /**
   * Expected-a-posteriori ability estimate.
   * @param {Array} items   administered items (with .a, .b)
   * @param {Array} scores  1/0 correctness aligned with `items`
   * @returns {{theta:number, se:number, n:number, converged:boolean}}
   */
  function estimateAbility(items, scores) {
    var n = (items && items.length) || 0;
    if (!n) return { theta: 0, se: 1, n: 0, converged: false };

    var grid = [], p = 0.5, k;
    for (var th = GRID_MIN; th <= GRID_MAX + 1e-9; th += GRID_STEP) grid.push(th);

    // log prior
    var logPrior = grid.map(function (t) {
      return -0.5 * Math.pow(t / PRIOR_SD, 2);
    });
    // normalising constant for the prior (cancel in the ratio, kept for stability)
    var logNorm = Math.log(PRIOR_SD * Math.sqrt(2 * Math.PI));
    for (k = 0; k < grid.length; k++) logPrior[k] -= logNorm;

    var post = new Array(grid.length);
    var sum = 0;
    for (var gi = 0; gi < grid.length; gi++) {
      var lp = logPrior[gi];
      for (var i = 0; i < n; i++) {
        var q = probCorrect(items[i], grid[gi]);
        var u = scores[i];
        lp += u ? Math.log(q) : Math.log(1 - q);
      }
      post[gi] = lp;
    }
    // stabilise with max
    var maxLp = -Infinity;
    for (gi = 0; gi < post.length; gi++) if (post[gi] > maxLp) maxLp = post[gi];
    for (gi = 0; gi < post.length; gi++) { post[gi] = Math.exp(post[gi] - maxLp); sum += post[gi]; }

    var mean = 0, m2 = 0;
    for (gi = 0; gi < grid.length; gi++) {
      var w = post[gi] / sum;
      mean += w * grid[gi];
    }
    for (gi = 0; gi < grid.length; gi++) {
      var d = grid[gi] - mean;
      m2 += (post[gi] / sum) * d * d;
    }
    return {
      theta: mean,
      se: Math.sqrt(Math.max(m2, 1e-6)),
      n: n,
      converged: true
    };
  }

  /* ---------------------------- adaptive selection ----------------------- */

  /**
   * Choose the next item for a computerised adaptive test.
   * Rule: keep the six domains balanced by picking the domain furthest behind
   * its quota, then choose within it the unused item with maximum Fisher
   * information at the current ability estimate (ties broken by discrimination).
   *
   * @param {Object} opts
   *   opts.pool       array of candidate items
   *   opts.usedIds    set/array of already administered item ids
   *   opts.theta      current ability estimate
   *   opts.counts     { domainKey: number administered }
   *   opts.quota      items per domain
   */
  function selectNextItem(opts) {
    var pool = opts.pool || [];
    var used = opts.usedIds || {};
    var counts = opts.counts || {};
    var quota = opts.quota || 5;
    var theta = typeof opts.theta === 'number' ? opts.theta : 0;

    var available = pool.filter(function (it) { return !used[it.id]; });
    if (!available.length) return null;

    // Every domain must be considered — including ones with nothing administered
    // yet — otherwise the first domain would soak up the whole quota.
    var keys = opts.domainKeys && opts.domainKeys.length
      ? opts.domainKeys.slice()
      : Object.keys(counts);
    var seen = {};
    keys.forEach(function (k) { seen[k] = true; });
    available.forEach(function (it) {
      if (!seen[it.domain]) { keys.push(it.domain); seen[it.domain] = true; }
    });

    // domain that is furthest behind its quota
    var bestDomain = null, worst = -Infinity;
    keys.forEach(function (k) {
      var c = counts[k] || 0;
      var deficit = (quota - c) / quota;
      if (deficit > worst + 1e-9) { worst = deficit; bestDomain = k; }
    });

    var candidates = bestDomain ? available.filter(function (it) { return it.domain === bestDomain; }) : available;
    if (!candidates.length) candidates = available;

    var best = null, bestInfo = -Infinity;
    candidates.forEach(function (it) {
      var info = information(it, theta);
      // small preference for higher discrimination at equal information
      var score = info + it.a * 0.01;
      if (score > bestInfo) { bestInfo = score; best = it; }
    });
    return best;
  }

  /* --------------------------- reliability (alpha) ------------------------ */

  /** Cronbach's alpha for a set of dichotomous scored items. */
  function cronbachAlpha(scores) {
    var k = scores.length;
    if (k < 2) return 0;
    var itemVars = 0, totalMean = 0, i;
    for (i = 0; i < k; i++) totalMean += scores[i];
    totalMean /= k;
    var totalSS = 0;
    for (i = 0; i < k; i++) {
      var d = scores[i] - totalMean;
      totalSS += d * d;
    }
    var totalVar = totalSS / (k - 1);
    for (i = 0; i < k; i++) {
      var p = scores[i];
      itemVars += p * (1 - p);
    }
    if (!totalVar) return 0;
    return (k / (k - 1)) * (1 - itemVars / totalVar);
  }

  /* ------------------------------ engagement ----------------------------- */

  /**
   * Response-quality diagnostics. These guard against meaningless results
   * produced by random clicking or extreme time pressure.
   */
  function engagement(responses, elapsedMs) {
    var flags = [];
    var answered = responses.filter(function (r) { return r.answered; });
    var times = answered.map(function (r) { return r.rtMs; }).sort(function (a, b) { return a - b; });
    var median = times.length ? times[Math.floor(times.length / 2)] : 0;
    var fastest = times.length ? times[0] : 0;

    // straight-lining: 80%+ of answers on a single option
    var counts = {};
    answered.forEach(function (r) { counts[r.chosen] = (counts[r.chosen] || 0) + 1; });
    var topOption = 0;
    Object.keys(counts).forEach(function (k) { if (counts[k] > topOption) topOption = counts[k]; });
    var straightline = answered.length >= 6 && topOption / answered.length >= 0.8;

    // rushing: very fast median AND low accuracy
    var correct = answered.filter(function (r) { return r.correct; }).length;
    var acc = answered.length ? correct / answered.length : 0;
    var rushed = median > 0 && median < 3000 && acc < 0.5;

    if (straightline) flags.push({ level: 'high', text: 'Your answers are heavily concentrated on a single option, which can indicate random or patterned responding.' });
    if (rushed) flags.push({ level: 'high', text: 'Response times are extremely short while accuracy is low — the result may underestimate your true ability.' });
    if (answered.length < 20) flags.push({ level: 'medium', text: 'Fewer than 20 items were answered, so the estimate is imprecise.' });
    if (elapsedMs > 0 && elapsedMs < 60000 && answered.length >= 10) flags.push({ level: 'low', text: 'The session was completed unusually fast, which may reflect familiarity with the item types.' });

    var index = 100;
    if (straightline) index -= 40;
    if (rushed) index -= 30;
    if (median < 4000) index -= 10;
    if (median > 25000) index -= 5;
    if (answered.length < 20) index -= 15;

    return {
      index: Math.max(0, Math.min(100, index)),
      medianRtMs: median,
      fastestRtMs: fastest,
      straightline: straightline,
      rushed: rushed,
      flags: flags
    };
  }

  /* ------------------------------ full report ---------------------------- */

  /**
   * Build the complete assessment report.
   * @param {Array} administered  items with response metadata
   *   { item, chosen (index|null), correct (bool), rtMs, answeredAt }
   * @param {Object} meta { elapsedMs, blueprint }
   */
  function buildReport(administered, meta) {
    meta = meta || {};
    var answers = administered.filter(function (r) { return r.answered; });
    var items = answers.map(function (r) { return r.item; });
    var scores = answers.map(function (r) { return r.correct ? 1 : 0; });

    var est = estimateAbility(items, scores);
    var theta = est.theta;
    var iq = Math.max(55, Math.min(145, Math.round(100 + 15 * theta)));
    var semIq = 15 * est.se;
    var ciLow = Math.max(40, Math.round(iq - 1.96 * semIq));
    var ciHigh = Math.min(160, Math.round(iq + 1.96 * semIq));
    var pr = percentile(theta);

    // accuracy & weighted accuracy
    var correctCount = scores.reduce(function (a, b) { return a + b; }, 0);
    var accuracy = answers.length ? correctCount / answers.length : 0;
    var wTotal = 0, wCorrect = 0;
    answers.forEach(function (r) { wTotal += r.item.a * r.item.b; wCorrect += r.correct ? r.item.a * r.item.b : 0; });

    // domain subscores
    var byDomain = {};
    answers.forEach(function (r) {
      var d = r.item.domain;
      byDomain[d] = byDomain[d] || { correct: 0, total: 0, rtSum: 0, rtN: 0, items: [], scores: [] };
      var b = byDomain[d];
      b.total++;
      if (r.correct) b.correct++;
      b.rtSum += r.rtMs; b.rtN++;
      b.items.push(r.item);
      b.scores.push(r.correct ? 1 : 0);
    });

    var totalScore = correctCount;
    var domains = Object.keys(byDomain).map(function (k) {
      var b = byDomain[k];
      var pct = b.total ? b.correct / b.total : 0;
      var sub = estimateAbility(b.items, b.scores);
      // general-ability loading: correlation of the domain score with the total
      var loading = correlation(b.scores, answers.map(function (r) { return r.correct ? 1 : 0; }));
      return {
        key: k,
        correct: b.correct,
        total: b.total,
        pct: pct,
        theta: sub.theta,
        iq: Math.round(100 + 15 * sub.theta),
        se: sub.se,
        meanRtMs: b.rtN ? b.rtSum / b.rtN : 0,
        alpha: cronbachAlpha(b.scores),
        loading: loading
      };
    }).sort(function (a, b) { return b.pct - a.pct; });

    // domain-level expected rank (how well this domain performed vs others)
    domains.forEach(function (d, i) {
      d.rank = i + 1;
      d.z = d.pct === 0 ? -1.5 : Math.min(1.5, (d.pct - accuracy) / 0.25);
    });

    var alpha = cronbachAlpha(scores);

    // test information curve
    var infoCurve = [];
    for (var th = -3; th <= 3.001; th += 0.25) {
      var I = 0;
      items.forEach(function (it) { I += information(it, th); });
      infoCurve.push({ theta: round(th, 2), info: round(I, 3) });
    }

    // item-level statistics
    var itemStats = answers.map(function (r, i) {
      return {
        id: r.item.id,
        domain: r.item.domain,
        tier: r.item.tier,
        b: r.item.b,
        a: r.item.a,
        correct: r.correct,
        chosen: r.chosen,
        rtMs: r.rtMs,
        pHat: r.item.b === 0 ? (r.correct ? 0.5 : 0.5) : round(probCorrect(r.item, theta), 3)
      };
    });

    var eng = engagement(
      answers.map(function (r) { return { answered: true, chosen: r.chosen, correct: r.correct, rtMs: r.rtMs }; }),
      meta.elapsedMs || 0
    );

    return {
      theta: round(theta, 4),
      se: round(est.se, 4),
      semIq: round(semIq, 2),
      iq: iq,
      ci: [ciLow, ciHigh],
      percentile: pr,
      nItems: administered.length,
      answered: answers.length,
      correct: correctCount,
      incorrect: answers.length - correctCount,
      unanswered: administered.length - answers.length,
      accuracy: round(accuracy, 4),
      alpha: round(Math.max(0, Math.min(1, alpha)), 3),
      alphaRaw: round(alpha, 3),
      domains: domains,
      itemStats: itemStats,
      infoCurve: infoCurve,
      engagement: eng,
      elapsedMs: meta.elapsedMs || 0,
      confidence: confidenceLabel(est.se)
    };
  }

  function confidenceLabel(se) {
    if (se < 0.25) return { label: 'High', note: 'Narrow estimate — the test discriminated well for this respondent.' };
    if (se < 0.35) return { label: 'Moderate', note: 'Reasonable precision; a second sitting would tighten it further.' };
    return { label: 'Low', note: 'Wide uncertainty — treat differences of a few points as noise.' };
  }

  function pearson(xs, ys) {
    var n = Math.min(xs.length, ys.length);
    if (n < 2) return 0;
    var mx = 0, my = 0, i;
    for (i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n; my /= n;
    var sxy = 0, sxx = 0, syy = 0;
    for (i = 0; i < n; i++) {
      var dx = xs[i] - mx, dy = ys[i] - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    if (!sxx || !syy) return 0;
    return sxy / Math.sqrt(sxx * syy);
  }

  function correlation(xs, ys) { return round(pearson(xs, ys), 3); }

  /* ------------------------------ labelling ------------------------------ */

  function iqLabel(iq) {
    if (iq >= 130) return 'Very superior';
    if (iq >= 120) return 'Superior';
    if (iq >= 110) return 'High average';
    if (iq >= 90) return 'Average';
    if (iq >= 80) return 'Low average';
    if (iq >= 70) return 'Borderline';
    return 'Below the usual range';
  }

  function bandDescription(iq) {
    if (iq >= 130) return 'Exceptionally strong reasoning across domains; typical of the top few percent of the population.';
    if (iq >= 120) return 'Well above average reasoning speed and accuracy; you handled the harder adaptive items efficiently.';
    if (iq >= 110) return 'Above average reasoning. You solved medium-difficulty items consistently and held accuracy under time pressure.';
    if (iq >= 90) return 'Typical adult reasoning performance, with expected variation between domains.';
    if (iq >= 80) return 'Slightly below the population average on this format; timed administration usually accounts for some of the gap.';
    if (iq >= 70) return 'Results below the usual range. Check the engagement notes — fatigue, language familiarity and familiarity with the format matter a great deal.';
    return 'Results are outside the usual range and are most likely affected by pacing, interruption or test anxiety rather than ability.';
  }

  var API = {
    logistic: logistic,
    probCorrect: probCorrect,
    information: information,
    normalCdf: normalCdf,
    percentile: percentile,
    estimateAbility: estimateAbility,
    selectNextItem: selectNextItem,
    cronbachAlpha: cronbachAlpha,
    engagement: engagement,
    buildReport: buildReport,
    iqLabel: iqLabel,
    bandDescription: bandDescription,
    correlation: correlation,
    round: round
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.CX_ENGINE = API;
})(typeof window !== 'undefined' ? window : globalThis);
