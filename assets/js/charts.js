/* ============================================================================
 * Cortexa — SVG chart primitives (zero dependencies)
 * ==========================================================================*/
(function (root) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function pdf(x, mu, sigma) {
    var z = (x - mu) / sigma;
    return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI));
  }

  /**
   * Normal distribution of the population with the respondent's position and
   * confidence interval marked.
   */
  function bellCurve(opts) {
    opts = opts || {};
    var W = 640, H = 250, padL = 34, padR = 18, padT = 30, padB = 30;
    var lo = 55, hi = 145;
    var iq = opts.iq == null ? 100 : opts.iq;
    var ci = opts.ci || [iq - 8, iq + 8];
    var pr = opts.percentile == null ? 50 : opts.percentile;

    var innerW = W - padL - padR, innerH = H - padT - padB;
    var x = function (v) { return padL + (v - lo) / (hi - lo) * innerW; };
    var y = function (p) { return padT + innerH - p * innerH; };

    var maxP = 0;
    for (var v = lo; v <= hi; v += 0.5) maxP = Math.max(maxP, pdf(v, 100, 15));

    var pts = [], area = '';
    for (var i = 0; i <= 180; i++) {
      var val = lo + (hi - lo) * (i / 180);
      var p = pdf(val, 100, 15) / maxP;
      pts.push([x(val), y(p)]);
    }
    var d = pts.map(function (p, idx) { return (idx ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');

    // shaded band from percentile midpoint to top (visual "your band")
    var bandLeft = 100 + 15 * invNorm(Math.min(0.999, Math.max(0.001, pr / 100)));
    var bandPath = 'M' + x(Math.max(lo, bandLeft)) + ' ' + y(0) +
      ' ' + pts.filter(function (p) { return p[0] >= x(Math.max(lo, bandLeft)); })
        .map(function (p) { return 'L' + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ') +
      ' L' + x(hi) + ' ' + y(0) + ' Z';

    var ticks = [55, 70, 85, 100, 115, 130, 145].map(function (t) {
      return '<line x1="' + x(t).toFixed(1) + '" y1="' + y(0) + '" x2="' + x(t).toFixed(1) + '" y2="' + (y(0) + 4) + '" class="axis"/>' +
        '<text x="' + x(t).toFixed(1) + '" y="' + (y(0) + 17) + '" class="axis-label" text-anchor="middle">' + t + '</text>';
    }).join('');

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart chart-bell" role="img" aria-label="Distribution of scores with your result marked">' +
      '<defs><linearGradient id="bellFill" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="var(--c1)" stop-opacity=".34"/><stop offset="1" stop-color="var(--c1)" stop-opacity=".03"/>' +
      '</linearGradient></defs>' +
      '<path d="' + bandPath + '" fill="var(--c1)" opacity=".10"/>' +
      '<path d="' + d + '" fill="none" stroke="var(--c1)" stroke-width="2.4" stroke-linejoin="round"/>' +
      '<path d="' + d + ' L' + x(hi).toFixed(1) + ' ' + y(0) + ' L' + x(lo).toFixed(1) + ' ' + y(0) + ' Z" fill="url(#bellFill)"/>' +
      '<rect x="' + x(ci[0]).toFixed(1) + '" y="' + y(1.02) + '" width="' + Math.max(1, x(ci[1]) - x(ci[0])).toFixed(1) + '" height="' + (y(0) - y(1.02)).toFixed(1) + '" fill="var(--c2)" opacity=".16" rx="3"/>' +
      '<line x1="' + x(iq).toFixed(1) + '" y1="' + (padT - 4) + '" x2="' + x(iq).toFixed(1) + '" y2="' + y(0) + '" stroke="var(--c1)" stroke-width="2.6"/>' +
      '<circle cx="' + x(iq).toFixed(1) + '" cy="' + y(pdf(iq, 100, 15) / maxP).toFixed(1) + '" r="6" fill="var(--c1)" stroke="var(--surface)" stroke-width="3"/>' +
      '<text x="' + x(iq).toFixed(1) + '" y="' + (padT - 10) + '" class="chart-value" text-anchor="middle">' + iq + '</text>' +
      ticks +
      '<text x="' + (padL + innerW / 2) + '" y="' + (H - 4) + '" class="axis-label" text-anchor="middle">Estimated IQ-style index</text>' +
      '</svg>';
  }

  /** Inverse standard normal CDF (Acklam's approximation, ~1e-9 accurate). */
  function invNorm(p) {
    if (p <= 0) return -8;
    if (p >= 1) return 8;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
      1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
      6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
      -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00,
      3.754408661907416e+00];
    var pl = 0.02425, q, r;
    if (p < pl) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - pl) {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  /** Radar chart of the six domain scores. */
  function radar(domains, meta, opts) {
    opts = opts || {};
    var size = 380, cx = size / 2, cy = size / 2 + 6, R = 132;
    var n = domains.length;
    if (!n) return '';
    var angles = domains.map(function (_, i) { return -Math.PI / 2 + i * 2 * Math.PI / n; });
    var pt = function (i, ratio) {
      return [cx + Math.cos(angles[i]) * R * ratio, cy + Math.sin(angles[i]) * R * ratio];
    };

    var grid = '';
    [0.25, 0.5, 0.75, 1].forEach(function (lvl) {
      var p = domains.map(function (_, i) { var q = pt(i, lvl); return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ');
      grid += '<polygon points="' + p + '" class="radar-grid"/>';
    });
    var spokes = angles.map(function (a, i) {
      var q = pt(i, 1);
      return '<line x1="' + cx + '" y1="' + cy + '" x2="' + q[0].toFixed(1) + '" y2="' + q[1].toFixed(1) + '" class="radar-grid"/>';
    }).join('');

    var vals = domains.map(function (d, i) { return pt(i, Math.max(0.04, Math.min(1, d.pct))); });
    var poly = vals.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');

    var labels = domains.map(function (d, i) {
      var q = pt(i, 1.19);
      var m = meta[d.key] || {};
      return '<text x="' + q[0].toFixed(1) + '" y="' + (q[1] + 4).toFixed(1) + '" class="radar-label" text-anchor="middle">' +
        esc((m.icon ? m.icon + ' ' : '') + (m.short || d.key)) +
        '</text>' +
        '<text x="' + q[0].toFixed(1) + '" y="' + (q[1] + 19).toFixed(1) + '" class="radar-value" text-anchor="middle">' +
        Math.round(d.pct * 100) + '%</text>';
    }).join('');

    var dots = vals.map(function (p, i) {
      return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4.5" class="radar-dot"/>';
    }).join('');

    return '<svg viewBox="0 0 ' + size + ' ' + (size + 12) + '" class="chart chart-radar" role="img" aria-label="Radar chart of domain scores">' +
      '<defs><radialGradient id="radarFill"><stop offset="0" stop-color="var(--c1)" stop-opacity=".45"/>' +
      '<stop offset="1" stop-color="var(--c2)" stop-opacity=".22"/></radialGradient></defs>' +
      grid + spokes +
      '<polygon points="' + poly + '" fill="url(#radarFill)" stroke="var(--c1)" stroke-width="2.2" stroke-linejoin="round"/>' +
      dots + labels +
      '</svg>';
  }

  /** Test information curve with the respondent's ability estimate marked. */
  function infoCurve(curve, theta, opts) {
    opts = opts || {};
    var W = 420, H = 190, padL = 36, padR = 12, padT = 12, padB = 28;
    var innerW = W - padL - padR, innerH = H - padT - padB;
    var maxI = 0.001;
    curve.forEach(function (p) { maxI = Math.max(maxI, p.info); });
    var x = function (t) { return padL + (t + 3) / 6 * innerW; };
    var y = function (v) { return padT + innerH - (v / maxI) * innerH; };
    var d = curve.map(function (p, i) { return (i ? 'L' : 'M') + x(p.theta).toFixed(1) + ' ' + y(p.info).toFixed(1); }).join(' ');
    var tx = x(Math.max(-3, Math.min(3, theta)));
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart chart-info" role="img" aria-label="Test information curve">' +
      '<line x1="' + padL + '" y1="' + y(0) + '" x2="' + (W - padR) + '" y2="' + y(0) + '" class="axis"/>' +
      '<path d="' + d + '" fill="none" stroke="var(--c2)" stroke-width="2.4" stroke-linejoin="round"/>' +
      '<line x1="' + tx.toFixed(1) + '" y1="' + padT + '" x2="' + tx.toFixed(1) + '" y2="' + y(0) + '" stroke="var(--c1)" stroke-width="2" stroke-dasharray="4 4"/>' +
      '<circle cx="' + tx.toFixed(1) + '" cy="' + y(curve.reduce(function (a, p) {
        return Math.abs(p.theta - theta) < Math.abs(a.theta - theta) ? p : a;
      }, curve[0]).info).toFixed(1) + '" r="5" fill="var(--c1)"/>' +
      '<text x="' + tx.toFixed(1) + '" y="' + (padT - 1) + '" class="axis-label" text-anchor="middle">your ability</text>' +
      '<text x="' + (padL + innerW / 2) + '" y="' + (H - 4) + '" class="axis-label" text-anchor="middle">ability (θ)</text>' +
      '<text x="6" y="' + (padT + 8) + '" class="axis-label">info</text>' +
      '</svg>';
  }

  /** Difficulty distribution of correct vs incorrect items. */
  function difficultyChart(stats) {
    var bins = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5];
    var labels = ['Very easy', 'Easy', 'Medium', 'Hard', 'Very hard'];
    var correct = [0, 0, 0, 0, 0], wrong = [0, 0, 0, 0, 0];
    stats.forEach(function (s) {
      var idx = 0;
      for (var i = 0; i < 5; i++) { if (s.b >= bins[i] && s.b < bins[i + 1]) { idx = i; break; } idx = i; }
      (s.correct ? correct : wrong)[idx]++;
    });
    var maxV = Math.max(1, Math.max.apply(null, correct), Math.max.apply(null, wrong));
    var rows = labels.map(function (l, i) {
      var wC = (correct[i] / maxV * 100).toFixed(1), wW = (wrong[i] / maxV * 100).toFixed(1);
      return '<div class="diff-row"><span class="diff-label">' + l + '</span>' +
        '<span class="diff-bar"><i class="ok" style="width:' + wC + '%"></i></span>' +
        '<span class="diff-bar"><i class="bad" style="width:' + wW + '%"></i></span>' +
        '<span class="diff-num">' + correct[i] + '/' + (correct[i] + wrong[i]) + '</span></div>';
    }).join('');
    return '<div class="diff-chart">' + rows +
      '<div class="diff-legend"><span><i class="ok"></i>correct</span><span><i class="bad"></i>incorrect</span></div></div>';
  }

  /** Response time scatter (seconds) coloured by correctness. */
  function rtScatter(stats) {
    var W = 420, H = 200, padL = 34, padR = 12, padT = 12, padB = 44;
    var innerW = W - padL - padR, innerH = H - padT - padB;
    var maxT = 10;
    stats.forEach(function (s) { maxT = Math.max(maxT, s.rtMs / 1000); });
    maxT = Math.ceil(maxT);
    var x = function (t) { return padL + (t + 2.5) / 5 * innerW; };
    var y = function (v) { return padT + innerH - (v / maxT) * innerH; };
    var dots = stats.map(function (s) {
      return '<circle cx="' + x(s.b).toFixed(1) + '" cy="' + y(s.rtMs / 1000).toFixed(1) + '" r="4.5" class="rt-dot ' + (s.correct ? 'ok' : 'bad') + '"><title>' +
        (s.correct ? 'correct' : 'incorrect') + ' · ' + (s.rtMs / 1000).toFixed(1) + 's</title></circle>';
    }).join('');
    var ticks = [];
    for (var t = -2; t <= 3; t += 1) {
      ticks.push('<text x="' + x(t).toFixed(1) + '" y="' + (y(0) + 16) + '" class="axis-label" text-anchor="middle">' + (t > 0 ? '+' + t : t) + '</text>');
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart chart-rt" role="img" aria-label="Response time against item difficulty">' +
      '<line x1="' + padL + '" y1="' + y(0) + '" x2="' + (W - padR) + '" y2="' + y(0) + '" class="axis"/>' +
      dots + ticks +
      '<text x="' + (padL + innerW / 2) + '" y="' + (H - 8) + '" class="axis-label" text-anchor="middle">item difficulty (b)</text>' +
      '<text x="4" y="' + (padT + 8) + '" class="axis-label">seconds</text>' +
      '</svg>';
  }

  /** Score history line chart. */
  function trend(history) {
    if (!history || history.length < 2) {
      return '<p class="muted small">Complete two or more assessments to see a trend.</p>';
    }
    var W = 420, H = 160, padL = 34, padR = 14, padT = 14, padB = 26;
    var innerW = W - padL - padR, innerH = H - padT - padB;
    var lo = 55, hi = 145;
    history.forEach(function (h) { lo = Math.min(lo, h.iq); hi = Math.max(hi, h.iq); });
    lo = Math.floor((lo - 5) / 5) * 5; hi = Math.ceil((hi + 5) / 5) * 5;
    if (hi - lo < 20) hi = lo + 20;
    var x = function (i) { return padL + (history.length === 1 ? innerW / 2 : i / (history.length - 1) * innerW); };
    var y = function (v) { return padT + innerH - (v - lo) / (hi - lo) * innerH; };
    var d = history.map(function (h, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(h.iq).toFixed(1); }).join(' ');
    var dots = history.map(function (h, i) {
      return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(h.iq).toFixed(1) + '" r="4.5" class="trend-dot"/>' +
        '<text x="' + x(i).toFixed(1) + '" y="' + (y(h.iq) - 10).toFixed(1) + '" class="chart-value" text-anchor="middle">' + h.iq + '</text>';
    }).join('');
    var bands = '';
    [70, 85, 100, 115, 130].forEach(function (t) {
      if (t < lo || t > hi) return;
      bands += '<line x1="' + padL + '" y1="' + y(t).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y(t).toFixed(1) + '" class="axis grid"/>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart chart-trend" role="img" aria-label="Your score history">' +
      bands + '<path d="' + d + '" fill="none" stroke="var(--c1)" stroke-width="2.4" stroke-linejoin="round"/>' + dots +
      '</svg>';
  }

  var API = { bellCurve: bellCurve, radar: radar, infoCurve: infoCurve, difficultyChart: difficultyChart, rtScatter: rtScatter, trend: trend, invNorm: invNorm };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.CX_CHARTS = API;
})(typeof window !== 'undefined' ? window : globalThis);
