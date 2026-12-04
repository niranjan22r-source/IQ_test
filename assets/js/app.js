/* ============================================================================
 * Cortexa — application controller
 * ==========================================================================*/
(function () {
  'use strict';

  var DATA = window.CX_DATA;
  var ENGINE = window.CX_ENGINE;
  var AI = window.CX_AI;
  var CHARTS = window.CX_CHARTS;

  var TOTAL_ITEMS = DATA.blueprint.length;      // 30
  var QUOTA = DATA.blueprint.perDomain;          // 5 per domain
  var TIME_LIMIT = 30 * 60;                     // seconds

  var SESSION_KEY = 'cortexa.session.v3';
  var HISTORY_KEY = 'cortexa.history.v3';
  var THEME_KEY = 'cortexa.theme';

  var state = {
    view: 'home',
    session: null,
    report: null,
    history: [],
    chat: [],
    aiBusy: false
  };
  var timerId = null;

  /* ------------------------------- utilities ----------------------------- */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  }

  function fmtMs(ms) {
    if (!ms) return '—';
    var s = ms / 1000;
    return (s < 10 ? s.toFixed(1) : Math.round(s)) + 's';
  }

  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) { return ''; }
  }

  function toast(msg, kind) {
    var t = document.createElement('div');
    t.className = 'toast' + (kind ? ' toast--' + kind : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('toast--out'); }, 2600);
    setTimeout(function () { t.remove(); }, 3100);
  }

  /* -------------------------------- storage ------------------------------ */

  function saveSession() {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(state.session)); } catch (e) { }
  }
  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { }
  }
  function loadSession() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      return (s && s.presented && s.presented.length) ? s : null;
    } catch (e) { return null; }
  }
  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch (e) { return []; }
  }
  function pushHistory(entry) {
    state.history.unshift(entry);
    state.history = state.history.slice(0, 12);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history)); } catch (e) { }
  }

  /* -------------------------------- theme -------------------------------- */

  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem(THEME_KEY, t); } catch (e) { }
    var b = $('#themeBtn');
    if (b) b.innerHTML = t === 'dark' ? sunIcon : moonIcon;
  }
  var sunIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.2v2.2M12 19.6v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.2 12h2.2M19.6 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
  var moonIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/></svg>';

  /* ------------------------------ session model -------------------------- */

  function newSession() {
    return {
      presented: [],          // items in presentation order
      responses: {},          // id -> {chosen, correct, rtMs, answered, answeredAt}
      counts: {},             // domain -> presented count
      usedIds: {},
      index: 0,
      left: TIME_LIMIT,
      startedAt: Date.now(),
      itemShownAt: Date.now(),
      completed: false
    };
  }

  function sessionItems() {
    var s = state.session;
    return s.presented.map(function (it) {
      var r = s.responses[it.id] || null;
      return { item: it, resp: r };
    });
  }

  function answeredCount() {
    if (!state.session) return 0;
    return countAnswered(state.session);
  }

  function countAnswered(s) {
    if (!s || !s.responses) return 0;
    var n = 0;
    Object.keys(s.responses).forEach(function (k) { if (s.responses[k].answered) n++; });
    return n;
  }

  function currentTheta() {
    var s = state.session, items = [], scores = [];
    s.presented.forEach(function (it) {
      var r = s.responses[it.id];
      if (r && r.answered) { items.push(it); scores.push(r.correct ? 1 : 0); }
    });
    if (!items.length) return 0;
    return ENGINE.estimateAbility(items, scores).theta;
  }

  function adaptiveLevel(theta) {
    if (theta >= 0.9) return { label: 'Advanced', cls: 'lv3' };
    if (theta >= 0.1) return { label: 'Challenging', cls: 'lv2' };
    return { label: 'Standard', cls: 'lv1' };
  }

  function startSession() {
    state.session = newSession();
    state.view = 'test';
    clearInterval(timerId);
    timerId = setInterval(tick, 1000);
    nextItem(true);
    render();
    window.scrollTo({ top: 0 });
  }

  function nextItem(silent) {
    var s = state.session;
    if (s.presented.length >= TOTAL_ITEMS) return false;
    var theta = currentTheta();
    var item = ENGINE.selectNextItem({
      pool: DATA.items,
      usedIds: s.usedIds,
      theta: theta,
      counts: s.counts,
      quota: QUOTA,
      domainKeys: DATA.domainKeys
    });
    if (!item) return false;
    s.presented.push(item);
    s.usedIds[item.id] = true;
    s.counts[item.domain] = (s.counts[item.domain] || 0) + 1;
    s.itemShownAt = Date.now();
    saveSession();
    return true;
  }

  function answer(itemId, chosen) {
    var s = state.session;
    var item = s.presented.filter(function (i) { return i.id === itemId; })[0];
    if (!item) return;
    var prev = s.responses[itemId];
    var rt = prev && prev.answered ? prev.rtMs : Date.now() - s.itemShownAt;
    s.responses[itemId] = {
      chosen: chosen,
      correct: chosen === item.key,
      rtMs: rt,
      answered: true,
      answeredAt: Date.now()
    };
    saveSession();
  }

  function skip(itemId) {
    var s = state.session;
    if (!s.responses[itemId]) {
      s.responses[itemId] = { chosen: null, correct: false, rtMs: Date.now() - s.itemShownAt, answered: false, answeredAt: Date.now() };
      saveSession();
    }
  }

  function toggleFlag(itemId) {
    var s = state.session;
    if (!s.flags) s.flags = {};
    s.flags[itemId] = !s.flags[itemId];
    saveSession();
    render();
  }

  function tick() {
    var s = state.session;
    if (!s || s.completed) return;
    s.left--;
    var el = $('#timer');
    if (el) {
      el.textContent = fmtClock(s.left);
      el.classList.toggle('timer--warn', s.left <= 300);
      el.classList.toggle('timer--crit', s.left <= 60);
    }
    var ring = $('#timerRing');
    if (ring) {
      var frac = Math.max(0, s.left / TIME_LIMIT);
      ring.style.setProperty('--frac', frac);
    }
    if (s.left % 5 === 0) saveSession();
    if (s.left <= 0) {
      clearInterval(timerId);
      toast('Time expired — your answers were submitted automatically', 'warn');
      finish();
    }
  }

  /* ------------------------------- finishing ----------------------------- */

  function finish() {
    var s = state.session;
    if (!s) return;
    clearInterval(timerId);
    s.completed = true;
    clearSession();
    Array.prototype.forEach.call(document.querySelectorAll('.modal'), function (x) { x.remove(); });

    var administered = s.presented.map(function (it) {
      var r = s.responses[it.id] || { chosen: null, correct: false, rtMs: 0, answered: false };
      return { item: it, chosen: r.chosen, correct: r.correct, rtMs: r.rtMs, answered: r.answered };
    });

    var report = ENGINE.buildReport(administered, { elapsedMs: (TIME_LIMIT - s.left) * 1000 });
    state.report = report;
    state.view = 'results';
    state.chat = [];

    pushHistory({
      ts: Date.now(),
      iq: report.iq,
      percentile: report.percentile,
      accuracy: report.accuracy,
      alpha: report.alpha,
      domains: report.domains.map(function (d) { return { key: d.key, pct: d.pct }; })
    });

    render();
    window.scrollTo({ top: 0 });
  }

  /* ------------------------------ rendering ------------------------------ */

  function render() {
    var app = $('#app');
    if (state.view === 'test') app.innerHTML = viewTest();
    else if (state.view === 'results') app.innerHTML = viewResults();
    else app.innerHTML = viewHome();
    document.body.dataset.view = state.view;
  }

  /* ------------------------------ HOME VIEW ------------------------------ */

  function viewHome() {
    var saved = loadSession();
    var hist = state.history;
    var best = hist.reduce(function (m, h) { return Math.max(m, h.iq); }, 0);

    var domainCards = DATA.domainKeys.map(function (k) {
      var d = DATA.domains[k];
      return '<article class="card domain-card">' +
        '<div class="domain-card__icon" aria-hidden="true">' + d.icon + '</div>' +
        '<h3>' + esc(d.name) + '</h3>' +
        '<p>' + esc(d.desc) + '</p>' +
        '<span class="pill">' + (DATA.itemsByDomain[k] || []).length + ' items · 3 difficulty levels</span>' +
        '</article>';
    }).join('');

    var historyBlock = hist.length
      ? '<section class="section" id="history"><div class="wrap">' +
        '<div class="section__head"><div><p class="eyebrow">Progress</p><h2>Your assessment history</h2></div>' +
        '<div class="stat-strip">' +
        '<div class="stat"><b>' + hist.length + '</b><small>assessments</small></div>' +
        '<div class="stat"><b>' + best + '</b><small>best index</small></div>' +
        '<div class="stat"><b>' + hist[0].iq + '</b><small>latest</small></div>' +
        '</div></div>' +
        '<div class="card"><div class="chart-wrap">' + CHARTS.trend(hist) + '</div>' +
        '<div class="history-list">' + hist.slice(0, 5).map(function (h) {
          return '<div class="history-row"><span class="history-date">' + fmtDate(h.ts) + '</span>' +
            '<span class="history-iq">' + h.iq + '</span>' +
            '<span class="history-meta">' + h.percentile + 'th pct · ' + Math.round(h.accuracy * 100) + '% accuracy</span>' +
            '<span class="history-domains">' + h.domains.map(function (d) {
              var m = DATA.domains[d.key] || {};
              return '<i title="' + esc(m.name || d.key) + '">' + (m.icon || '') + Math.round(d.pct * 100) + '</i>';
            }).join('') + '</span></div>';
        }).join('') + '</div></div></div></section>'
      : '';

    return '' +
      '<section class="hero"><div class="wrap hero__grid">' +
      '<div class="hero__copy">' +
      '<p class="eyebrow"><span class="pulse"></span>Computerised adaptive assessment · IRT-scored</p>' +
      '<h1>Measure how you <span class="grad">actually think.</span></h1>' +
      '<p class="lede">A 30-item adaptive battery across six cognitive domains. The engine estimates your ability after every answer and selects the next item to maximise measurement precision — so the score comes with a real confidence interval, not a guess.</p>' +
      '<div class="hero__actions">' +
      (saved ? '<button class="btn btn--primary btn--lg" data-act="resume">Resume session <span class="btn__meta">' + countAnswered(saved) + '/' + saved.presented.length + ' answered</span></button>' +
        '<button class="btn btn--ghost btn--lg" data-act="start">Start fresh</button>'
        : '<button class="btn btn--primary btn--lg" data-act="intro">Start assessment</button>' +
        '<button class="btn btn--ghost btn--lg" data-act="how">How it works</button>') +
      '</div>' +
      '<div class="hero__trust">' +
      '<span>2PL IRT scoring</span><span>Bayesian EAP estimate</span><span>Confidence interval</span><span>AI debrief</span>' +
      '</div></div>' +
      '<div class="hero__panel">' +
      '<div class="panel-card">' +
      '<div class="panel-row"><span>Items</span><b>30 adaptive</b></div>' +
      '<div class="panel-row"><span>Domains</span><b>6</b></div>' +
      '<div class="panel-row"><span>Time limit</span><b>30 minutes</b></div>' +
      '<div class="panel-row"><span>Scoring</span><b>IRT · EAP · percentile</b></div>' +
      '<div class="panel-row"><span>Output</span><b>Index · CI · profile · plan</b></div>' +
      '</div>' +
      '<div class="panel-note">Every result is reported with its uncertainty. No inflated scores, no clinical claims.</div>' +
      '</div>' +
      '</div></section>' +

      '<section class="section" id="how"><div class="wrap">' +
      '<div class="section__head"><div><p class="eyebrow">Method</p><h2>How Cortexa scores you</h2></div></div>' +
      '<div class="steps">' +
      step(1, 'Adaptive administration', 'Each answer updates a Bayesian ability estimate. The next item is chosen for maximum statistical information at that ability level, so easy and hard items are never wasted.') +
      step(2, 'Item response theory', 'Every item carries a difficulty (b) and discrimination (a) parameter. A 2PL model estimates how likely you are to answer items of each difficulty.') +
      step(3, 'Precision and honesty', 'The report gives a point estimate, a 95% confidence interval, a percentile rank, reliability (Cronbach’s alpha) and response-quality flags — so you know exactly how much to trust it.') +
      '</div></div></section>' +

      '<section class="section" id="domains"><div class="wrap">' +
      '<div class="section__head"><div><p class="eyebrow">Blueprint</p><h2>Six domains, 90 calibrated items</h2>' +
      '<p class="section__sub">The bank is drawn from 90 items graded across three difficulty levels. The adaptive engine picks the item that measures you best, not the one you can guess.</p></div></div>' +
      '<div class="grid grid--domains">' + domainCards + '</div>' +
      '</div></section>' +

      '<section class="section section--alt" id="ai"><div class="wrap ai-promo">' +
      '<div><p class="eyebrow">Optional</p><h2>Bring your own AI key</h2>' +
      '<p class="section__sub">Connect any OpenAI-compatible endpoint (or Anthropic) to unlock a personalised debrief, a coach that explains every item you missed, and a training plan built from your profile. The key stays in your browser and nothing is sent until you ask.</p>' +
      '<button class="btn btn--primary" data-act="ai-settings">Configure AI</button></div>' +
      '<div class="ai-promo__card"><div class="ai-orb"></div>' +
      '<ul class="tick-list"><li>Personalised debrief from your real numbers</li><li>Coach chat grounded in your missed items</li><li>Item-by-item teaching mode</li><li>Works fully offline with the built-in Insight Engine</li></ul></div>' +
      '</div></section>' +

      historyBlock +

      '<section class="section" id="faq"><div class="wrap narrow">' +
      '<div class="section__head"><div><p class="eyebrow">Questions</p><h2>Frequently asked</h2></div></div>' +
      faq('Is this a clinical IQ test?', 'No. Cortexa is an educational screening instrument. It is not standardised, proctored or validated for diagnosis, and the report says so explicitly. For formal assessment, see a licensed psychologist.') +
      faq('Why is my score given as a range?', 'Because a 30-item test cannot produce an exact number. The interval is the standard error of the ability estimate converted to IQ points — it shrinks when you answer consistently and widens when you rush or guess.') +
      faq('Can I use my own AI model?', 'Yes. The AI panel accepts any OpenAI-compatible endpoint (OpenAI, Groq, Together, Ollama, LM Studio…) plus Anthropic. Keys are stored locally and are never sent to us.') +
      faq('Is my data uploaded anywhere?', 'No. Sessions and history stay in this browser. Only the AI features you explicitly trigger send data — and then only to the provider you configured.') +
      '</div></section>';
  }

  function step(n, title, body) {
    return '<div class="step"><span class="step__n">' + n + '</span><h3>' + esc(title) + '</h3><p>' + esc(body) + '</p></div>';
  }
  function faq(q, a) {
    return '<details class="faq"><summary>' + esc(q) + '</summary><p>' + esc(a) + '</p></details>';
  }

  /* ------------------------------ TEST VIEW ------------------------------ */

  function viewTest() {
    var s = state.session;
    if (!s || !s.presented.length) return '<div class="wrap empty">No active session.</div>';
    var idx = s.index;
    var entry = s.presented[idx];
    var item = entry;
    var resp = s.responses[item.id] || null;
    var theta = currentTheta();
    var level = adaptiveLevel(theta);
    var answered = answeredCount();
    var total = s.presented.length;
    var domain = DATA.domains[item.domain];
    var flags = s.flags || {};

    var options = item.options.map(function (o, i) {
      var selected = resp && resp.answered && resp.chosen === i;
      return '<button class="option' + (selected ? ' option--selected' : '') + '" data-act="answer" data-i="' + i + '" data-id="' + item.id + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
        '<span class="option__key">' + String.fromCharCode(65 + i) + '</span>' +
        '<span class="option__text">' + esc(o) + '</span>' +
        '<span class="option__mark">' + (selected ? '✓' : '') + '</span></button>';
    }).join('');

    var map = s.presented.map(function (it, i) {
      var r = s.responses[it.id];
      var cls = 'qmap__cell';
      if (r && r.answered) cls += ' qmap__cell--done';
      if (i === idx) cls += ' qmap__cell--current';
      if (flags[it.id]) cls += ' qmap__cell--flag';
      return '<button class="' + cls + '" data-act="jump" data-i="' + i + '" title="Question ' + (i + 1) + '">' + (i + 1) + '</button>';
    }).join('');

    var domainCounts = DATA.domainKeys.map(function (k) {
      var c = s.counts[k] || 0;
      return '<li><span class="dc__name">' + DATA.domains[k].icon + ' ' + DATA.domains[k].short + '</span>' +
        '<span class="dc__bar"><i style="width:' + (c / QUOTA * 100) + '%"></i></span>' +
        '<span class="dc__num">' + c + '/' + QUOTA + '</span></li>';
    }).join('');

    var isLast = total >= TOTAL_ITEMS;

    return '' +
      '<div class="testwrap">' +
      '<aside class="rail">' +
      '<div class="rail__block rail__timer">' +
      '<div class="timer-ring" id="timerRing"><div class="timer-ring__inner"><span class="timer" id="timer">' + fmtClock(s.left) + '</span><small>remaining</small></div></div>' +
      '<div class="rail__meta"><div><b>' + answered + '</b><small>answered</small></div><div><b>' + (total - answered) + '</b><small>remaining</small></div></div>' +
      '</div>' +
      '<div class="rail__block"><h4>Adaptive level</h4><div class="level level--' + level.cls + '">' + level.label + '</div><p class="rail__note">The engine re-estimates your ability after every answer and selects the next item for maximum information.</p></div>' +
      '<div class="rail__block"><h4>Domain coverage</h4><ul class="dc">' + domainCounts + '</ul></div>' +
      '<div class="rail__block rail__block--actions"><button class="btn btn--primary btn--block" data-act="submit">' + (isLast ? 'Submit assessment' : 'Submit early') + '</button>' +
      '<button class="btn btn--ghost btn--block" data-act="quit">Save &amp; exit</button></div>' +
      '</aside>' +

      '<main class="qstage">' +
      '<div class="qstage__head">' +
      '<div class="qstage__crumb"><span class="chip chip--domain">' + domain.icon + ' ' + esc(domain.name) + '</span>' +
      '<span class="chip">Item ' + (idx + 1) + ' of ' + TOTAL_ITEMS + '</span>' +
      '<span class="chip chip--diff">Difficulty ' + (item.tier === 3 ? 'hard' : item.tier === 2 ? 'medium' : 'easy') + '</span></div>' +
      '<button class="iconbtn' + (flags[item.id] ? ' iconbtn--on' : '') + '" data-act="flag" title="Flag for review (F)">⚑</button>' +
      '</div>' +

      '<div class="progress"><i style="width:' + (answered / TOTAL_ITEMS * 100) + '%"></i></div>' +

      '<article class="card qcard">' +
      '<h2 class="qcard__q">' + esc(item.q) + '</h2>' +
      '<div class="options">' + options + '</div>' +
      '<p class="qcard__hint">Press <kbd>1</kbd>–<kbd>4</kbd> to answer, <kbd>←</kbd>/<kbd>→</kbd> to move, <kbd>F</kbd> to flag.</p>' +
      '</article>' +

      '<div class="qstage__foot">' +
      '<button class="btn btn--ghost" data-act="prev"' + (idx === 0 ? ' disabled' : '') + '>← Previous</button>' +
      '<button class="btn btn--ghost" data-act="skip">Skip</button>' +
      '<button class="btn btn--primary" data-act="next">' + (isLast ? 'Finish →' : 'Next →') + '</button>' +
      '</div>' +

      '<section class="card qmap">' +
      '<div class="qmap__head"><b>Question map</b><span class="muted small">' + answered + ' answered · ' + Object.keys(flags).filter(function (k) { return flags[k]; }).length + ' flagged</span></div>' +
      '<div class="qmap__grid">' + map + '</div>' +
      '<div class="qmap__legend"><span><i class="lg lg--done"></i>answered</span><span><i class="lg lg--flag"></i>flagged</span><span><i class="lg lg--cur"></i>current</span></div>' +
      '</section>' +
      '</main></div>';
  }

  /* ---------------------------- RESULTS VIEW ----------------------------- */

  function viewResults() {
    var R = state.report;
    if (!R) return '<div class="wrap empty">No results available.</div>';

    var domains = R.domains;
    var strongest = domains[0], weakest = domains[domains.length - 1];
    var meta = DATA.domains;

    var domainRows = domains.map(function (d) {
      var m = meta[d.key] || {};
      return '<tr>' +
        '<td class="td-domain"><span class="dom-dot">' + (m.icon || '') + '</span><div><b>' + esc(m.name || d.key) + '</b><small>' + esc(m.desc || '') + '</small></div></td>' +
        '<td><div class="mini-bar"><i style="width:' + (d.pct * 100) + '%"></i></div></td>' +
        '<td class="num">' + Math.round(d.pct * 100) + '%</td>' +
        '<td class="num">' + d.correct + '/' + d.total + '</td>' +
        '<td class="num">' + d.iq + '</td>' +
        '<td class="num">' + (d.loading >= 0 ? '+' : '') + d.loading + '</td>' +
        '<td class="num">' + fmtMs(d.meanRtMs) + '</td>' +
        '</tr>';
    }).join('');

    var missed = state.session ? state.session.presented.map(function (it) {
      var r = state.session.responses[it.id] || {};
      return {
        item: it, chosen: r.chosen, answered: r.answered, rtMs: r.rtMs,
        chosenText: r.answered ? it.options[r.chosen] : null,
        correctText: it.options[it.key]
      };
    }) : [];

    var missedOnly = missed.filter(function (m) { return !m.answered || !m.item || m.chosen !== m.item.key; });

    var reviewRows = missed.map(function (m, i) {
      var ok = m.answered && m.chosen === m.item.key;
      return '<article class="review ' + (ok ? 'review--ok' : 'review--bad') + '">' +
        '<div class="review__head"><span class="chip chip--domain">' + (meta[m.item.domain] || {}).icon + ' ' + esc((meta[m.item.domain] || {}).short || m.item.domain) + '</span>' +
        '<span class="chip">Item ' + (i + 1) + '</span>' +
        '<span class="chip">b = ' + m.item.b.toFixed(1) + '</span>' +
        '<span class="chip">' + fmtMs(m.rtMs) + '</span></div>' +
        '<h4>' + esc(m.item.q) + '</h4>' +
        '<div class="review__ans"><span class="' + (ok ? 'ok' : 'bad') + '">Your answer: ' + (m.answered ? esc(m.chosenText) : 'not answered') + '</span>' +
        (ok ? '' : '<span class="ok">Correct: ' + esc(m.correctText) + '</span>') + '</div>' +
        '<p class="review__why">💡 ' + esc(m.item.why) + '</p>' +
        (AI.isConfigured() ? '<button class="btn btn--mini" data-act="explain" data-id="' + m.item.id + '">Explain with AI</button>' : '') +
        '</article>';
    }).join('');

    var engFlags = R.engagement.flags.map(function (f) {
      return '<li class="flag flag--' + f.level + '"><span>' + esc(f.text) + '</span></li>';
    }).join('');

    return '' +
      '<section class="results">' +
      '<div class="wrap">' +

      '<header class="results__head">' +
      '<div><p class="eyebrow">Cortexa assessment report</p><h1>Your cognitive profile</h1>' +
      '<p class="muted">' + fmtDate(Date.now()) + ' · ' + R.answered + ' items answered · ' + fmtClock(Math.round(R.elapsedMs / 1000)) + ' elapsed</p></div>' +
      '<div class="results__actions"><button class="btn btn--ghost" data-act="print">Print / PDF</button>' +
      '<button class="btn btn--ghost" data-act="ai-settings">AI settings</button>' +
      '<button class="btn btn--primary" data-act="start">New assessment</button></div>' +
      '</header>' +

      '<div class="score-grid">' +
      '<article class="card score-card">' +
      '<div class="score-card__top"><div><p class="muted small">Estimated cognitive index</p>' +
      '<div class="score-card__num">' + R.iq + '</div>' +
      '<div class="score-card__label">' + esc(ENGINE.iqLabel(R.iq)) + '</div></div>' +
      '<div class="score-card__meta"><div><b>' + R.percentile + 'th</b><small>percentile</small></div>' +
      '<div><b>' + R.ci[0] + '–' + R.ci[1] + '</b><small>95% interval</small></div>' +
      '<div><b>' + R.semIq + '</b><small>± SEM (IQ)</small></div></div></div>' +
      '<div class="chart-wrap">' + CHARTS.bellCurve({ iq: R.iq, ci: R.ci, percentile: R.percentile }) + '</div>' +
      '<p class="score-card__note">' + esc(ENGINE.bandDescription(R.iq)) + '</p>' +
      '</article>' +

      '<article class="card stat-card"><h3>Test quality</h3>' +
      '<div class="stat-grid">' +
      '<div class="stat"><b>' + R.alpha.toFixed(2) + '</b><small>reliability</small></div>' +
      '<div class="stat"><b>' + R.confidence.label + '</b><small>precision</small></div>' +
      '<div class="stat"><b>' + R.engagement.index + '</b><small>engagement /100</small></div>' +
      '<div class="stat"><b>' + Math.round(R.accuracy * 100) + '%</b><small>accuracy</small></div>' +
      '<div class="stat"><b>' + fmtMs(R.engagement.medianRtMs) + '</b><small>median/item</small></div>' +
      '<div class="stat"><b>' + R.domains.length + '</b><small>domains scored</small></div>' +
      '</div>' +
      (engFlags ? '<ul class="flags">' + engFlags + '</ul>' : '<p class="ok small">No response-quality concerns detected.</p>') +
      '<p class="muted small">Internal consistency (Cronbach’s α) of ' + R.alpha.toFixed(2) + ' is ' + (R.alpha >= 0.8 ? 'in the range normally expected for a professional cognitive battery' : R.alpha >= 0.7 ? 'acceptable for a short screening form' : 'low — treat the result as indicative only') + '.</p>' +
      '</article>' +
      '</div>' +

      '<div class="two-col">' +
      '<article class="card"><h3>Domain profile</h3>' +
      '<div class="chart-wrap chart-wrap--radar">' + CHARTS.radar(domains, meta) + '</div>' +
      '<p class="muted small">Radial axis = accuracy per domain. "Loading" (r) is the correlation between the domain score and total score — how much each domain contributes to general ability.</p></article>' +
      '<article class="card"><h3>Measurement precision</h3>' +
      '<div class="chart-wrap">' + CHARTS.infoCurve(R.infoCurve, R.theta) + '</div>' +
      '<p class="muted small">Test information by ability level. Information is highest where the test discriminates best — around your estimate of θ = ' + R.theta + '. ' + esc(R.confidence.note) + '</p></article>' +
      '</div>' +

      '<article class="card tablecard"><h3>Domain breakdown</h3>' +
      '<table class="table"><thead><tr><th>Domain</th><th>Accuracy</th><th>%</th><th>Items</th><th>Index</th><th>Loading</th><th>Avg time</th></tr></thead>' +
      '<tbody>' + domainRows + '</tbody></table>' +
      '<div class="strengths"><div class="strength strength--up"><b>Strongest</b><span>' + esc((meta[strongest.key] || {}).name || strongest.key) + ' · ' + Math.round(strongest.pct * 100) + '%</span></div>' +
      '<div class="strength strength--down"><b>Development focus</b><span>' + esc((meta[weakest.key] || {}).name || weakest.key) + ' · ' + Math.round(weakest.pct * 100) + '%</span></div></div>' +
      '</article>' +

      '<div class="two-col">' +
      '<article class="card"><h3>Accuracy by item difficulty</h3>' + CHARTS.difficultyChart(R.itemStats) +
      '<p class="muted small">If the hardest band scores as well as the easy band, your adaptive path was well targeted and the estimate is sharp.</p></article>' +
      '<article class="card"><h3>Response behaviour</h3>' + CHARTS.rtScatter(R.itemStats) +
      '<p class="muted small">Each dot is one item: horizontal = calibrated difficulty, vertical = seconds taken. Clusters in the top-left are items that were hard <em>and</em> slow — the usual source of lost points.</p></article>' +
      '</div>' +

      '<article class="card aicard">' +
      '<div class="aicard__head"><div><p class="eyebrow">Analysis</p><h3>AI debrief &amp; coach</h3>' +
      '<p class="muted small">' + (AI.isConfigured()
        ? 'Using ' + esc(AI.getConfig().model) + ' · your report is sent to the provider you configured.'
        : 'Running the built-in Insight Engine. Connect your own model for a fully personalised, conversational debrief.') + '</p></div>' +
      '<div class="aicard__actions"><button class="btn btn--primary" data-act="ai-debrief" ' + (state.aiBusy ? 'disabled' : '') + '>' + (state.aiBusy ? 'Analysing…' : 'Generate debrief') + '</button>' +
      '<button class="btn btn--ghost" data-act="ai-settings">Configure</button></div></div>' +
      '<div class="aiout" id="aiOut">' + (state.aiOut || '<p class="muted">No analysis generated yet.</p>') + '</div>' +
      '<div class="chat">' +
      '<div class="chat__log" id="chatLog">' + (state.chat.length ? state.chat.map(chatBubble).join('') : '<p class="muted small">Ask anything about your profile, your confidence interval, or the items you missed.</p>') + '</div>' +
      '<form class="chat__form" id="chatForm"><input id="chatInput" type="text" placeholder="Ask your coach: “Why is my spatial score low?”" autocomplete="off"><button class="btn btn--primary" type="submit">Send</button></form>' +
      '</div></article>' +

      '<article class="card warn"><b>Professional notice.</b> This is an educational cognitive screening tool, not a clinically validated or diagnostic IQ instrument. Scores are estimates for self-reflection and must not be used for medical, legal, educational placement, or employment decisions. For a formal evaluation, consult a licensed psychologist using standardised, proctored assessments.</article>' +

      '<section class="reviews"><div class="section__head"><div><p class="eyebrow">Item level</p><h2>Full item review</h2></div>' +
      '<div class="segmented"><button class="seg' + (state.reviewFilter === 'all' ? ' seg--on' : '') + '" data-act="review-filter" data-f="all">All ' + missed.length + '</button>' +
      '<button class="seg' + (state.reviewFilter === 'missed' ? ' seg--on' : '') + '" data-act="review-filter" data-f="missed">Missed ' + missedOnly.length + '</button></div></div>' +
      '<div class="reviews__list">' + (state.reviewFilter === 'missed' ? missedOnly : missed).map(function (m, i) {
        var ok = m.answered && m.chosen === m.item.key;
        return '<article class="review ' + (ok ? 'review--ok' : 'review--bad') + '">' +
          '<div class="review__head"><span class="chip chip--domain">' + (meta[m.item.domain] || {}).icon + ' ' + esc((meta[m.item.domain] || {}).short || m.item.domain) + '</span>' +
          '<span class="chip">Item ' + (i + 1) + '</span><span class="chip">b = ' + m.item.b.toFixed(1) + '</span><span class="chip">' + fmtMs(m.rtMs) + '</span></div>' +
          '<h4>' + esc(m.item.q) + '</h4>' +
          '<div class="review__ans"><span class="' + (ok ? 'ok' : 'bad') + '">Your answer: ' + (m.answered ? esc(m.chosenText) : 'not answered') + '</span>' +
          (ok ? '' : '<span class="ok">Correct: ' + esc(m.correctText) + '</span>') + '</div>' +
          '<p class="review__why">💡 ' + esc(m.item.why) + '</p>' +
          (AI.isConfigured() ? '<button class="btn btn--mini" data-act="explain" data-id="' + m.item.id + '">Explain with AI</button>' : '') +
          '</article>';
      }).join('') + '</div></section>' +

      '</div></section>';
  }

  function chatBubble(m) {
    return '<div class="bubble bubble--' + m.role + '">' + AI.mdToHtml(m.content) + '</div>';
  }

  /* ------------------------------- AI panel ------------------------------ */

  function missedContext() {
    var s = state.session;
    if (!s) return [];
    return s.presented.map(function (it) {
      var r = s.responses[it.id] || {};
      return {
        id: it.id, domain: it.domain, tier: it.tier, q: it.q, options: it.options, key: it.key, why: it.why,
        b: it.b, a: it.a,
        chosenText: r.answered ? it.options[r.chosen] : null,
        correctText: it.options[it.key]
      };
    }).filter(function (m) { return !m.chosenText || m.chosenText !== m.correctText; });
  }

  function runDebrief() {
    var out = $('#aiOut');
    if (!out) return;
    state.aiBusy = true;
    out.innerHTML = '<div class="loading"><span class="spinner"></span><p>Analysing your report…</p></div>';
    AI.debrief(state.report, DATA.domains, missedContext())
      .then(function (res) {
        state.aiOut = '<div class="aiout__badge aiout__badge--' + res.source + '">' + (res.source === 'ai' ? 'AI generated' : 'Insight Engine (offline)') + '</div>' + AI.mdToHtml(res.text);
        state.aiBusy = false;
        out.innerHTML = state.aiOut;
      })
      .catch(function (err) {
        state.aiBusy = false;
        state.aiOut = '<div class="aiout__badge aiout__badge--error">Unavailable</div><p class="bad">' + esc(err.message) + '</p>' +
          '<p class="muted small">Falling back to the offline Insight Engine is possible — open <b>AI settings</b> and check the endpoint, model and key.</p>';
        out.innerHTML = state.aiOut;
      });
  }

  function runExplain(id) {
    var s = state.session;
    if (!s) return;
    var item = s.presented.filter(function (i) { return i.id === id; })[0];
    if (!item) return;
    toast('Asking the coach to explain this item…', 'info');
    AI.explainItem(item, state.report, DATA.domains).then(function (res) {
      state.chat.push({ role: 'assistant', content: '**Item ' + item.id + '** — ' + item.q + '\n\n' + res.text });
      render();
      var log = $('#chatLog');
      if (log) log.scrollTop = log.scrollHeight;
    }).catch(function (e) {
      toast('AI request failed: ' + e.message, 'error');
    });
  }

  function runAsk(question) {
    state.chat.push({ role: 'user', content: question });
    render();
    var log = $('#chatLog');
    if (log) log.scrollTop = log.scrollHeight;
    AI.ask(question, state.report, DATA.domains, missedContext(), state.chat.slice(0, -1))
      .then(function (res) {
        state.chat.push({ role: 'assistant', content: res.text });
        render();
        var l = $('#chatLog');
        if (l) l.scrollTop = l.scrollHeight;
      })
      .catch(function (e) {
        state.chat.push({ role: 'assistant', content: 'I could not reach the AI provider: ' + e.message + '\n\nYou can still use the **Insight Engine** debrief, which works offline.' });
        render();
      });
  }

  /* ------------------------------- modals -------------------------------- */

  function openModal(html, opts) {
    opts = opts || {};
    Array.prototype.forEach.call(document.querySelectorAll('.modal'), function (x) { x.remove(); });
    var m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = '<div class="modal__panel' + (opts.wide ? ' modal__panel--wide' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    m.addEventListener('click', function (e) { if (e.target === m && opts.dismissable !== false) m.remove(); });
    document.body.appendChild(m);
    return m;
  }

  function introModal() {
    var saved = loadSession();
    var m = openModal(
      '<h2>Administration protocol</h2>' +
      '<p class="muted">Read the conditions before the timer starts. The assessment adapts to you in real time, so consistency matters more than speed.</p>' +
      '<ul class="tick-list tick-list--boxed">' +
      '<li><b>30 items, 30 minutes.</b> Items are selected adaptively — you will see a mix of easy and hard.</li>' +
      '<li><b>Quiet setting, no aids.</b> No calculators, notes or search engines. Standard practice for cognitive testing.</li>' +
      '<li><b>Answer, don’t guess-and-hold.</b> You can skip and return, and you can change answers any time before submitting.</li>' +
      '<li><b>Flag uncertainty.</b> Items you are unsure about can be flagged for a second look.</li>' +
      '<li><b>Report precision.</b> You will receive an index, a 95% confidence interval, percentile, reliability and an item-level review.</li>' +
      '</ul>' +
      '<p class="muted small">This is an educational screening instrument. It is not a clinical diagnosis and must not be used for medical, legal, educational or employment decisions.</p>' +
      '<label class="check"><input type="checkbox" id="ackChk"> <span>I understand the conditions and wish to begin.</span></label>' +
      '<div class="modal__actions"><button class="btn btn--ghost" data-act="close-modal">Cancel</button>' +
      '<button class="btn btn--primary" data-act="confirm-start"' + (saved ? '' : '') + '>Begin assessment</button></div>');

    m.querySelector('[data-act="confirm-start"]').addEventListener('click', function () {
      if (!m.querySelector('#ackChk').checked) { toast('Please confirm the conditions to continue.', 'warn'); return; }
      m.remove();
      startSession();
    });
  }

  function aiSettingsModal() {
    var cfg = AI.getConfig();
    var providers = [
      { id: 'openai', label: 'OpenAI-compatible (OpenAI, Groq, Together, Azure, OpenRouter…)' },
      { id: 'anthropic', label: 'Anthropic Messages API' },
      { id: 'local', label: 'Local runtime (Ollama / LM Studio — no key required)' }
    ];
    var m = openModal(
      '<h2>AI configuration</h2>' +
      '<p class="muted small">Your key is stored in this browser only and is sent to the provider you choose — never to us. Data leaves your device only when you press an AI button.</p>' +
      '<div class="field"><label for="aiProv">Provider</label><select id="aiProv">' +
      providers.map(function (p) { return '<option value="' + p.id + '"' + (cfg.provider === p.id ? ' selected' : '') + '>' + p.label + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><label for="aiUrl">Base URL</label><input id="aiUrl" type="text" value="' + esc(cfg.baseUrl) + '" placeholder="https://api.openai.com/v1"></div>' +
      '<div class="field"><label for="aiModel">Model</label><input id="aiModel" type="text" value="' + esc(cfg.model) + '" placeholder="gpt-4o-mini"></div>' +
      '<div class="field"><label for="aiKey">API key</label><input id="aiKey" type="password" value="' + esc(cfg.key) + '" placeholder="sk-…" autocomplete="off"></div>' +
      '<div class="field field--inline"><label class="check"><input type="checkbox" id="aiRemember"' + (cfg.remember ? ' checked' : '') + '> <span>Remember the key on this device</span></label></div>' +
      '<div class="modal__actions"><button class="btn btn--ghost" data-act="ai-clear">Clear key</button>' +
      '<button class="btn btn--ghost" data-act="ai-test">Test connection</button>' +
      '<button class="btn btn--primary" data-act="ai-save">Save</button></div>' +
      '<div id="aiTestOut" class="muted small"></div>', { wide: true });

    function collect() {
      return {
        provider: m.querySelector('#aiProv').value,
        baseUrl: m.querySelector('#aiUrl').value.trim(),
        model: m.querySelector('#aiModel').value.trim(),
        key: m.querySelector('#aiKey').value.trim(),
        remember: m.querySelector('#aiRemember').checked
      };
    }

    m.querySelector('[data-act="ai-save"]').addEventListener('click', function () {
      AI.setConfig(collect());
      toast('AI settings saved.', 'ok');
      m.remove();
      if (state.view === 'results') render();
    });
    m.querySelector('[data-act="ai-clear"]').addEventListener('click', function () {
      AI.clearKey();
      m.querySelector('#aiKey').value = '';
      toast('API key cleared.', 'ok');
    });
    m.querySelector('[data-act="ai-test"]').addEventListener('click', function () {
      var out = m.querySelector('#aiTestOut');
      var next = collect();
      AI.setConfig(next);
      out.textContent = 'Testing ' + next.model + '…';
      AI.chat([{ role: 'user', content: 'Reply with exactly: OK' }], { maxTokens: 12 })
        .then(function (t) { out.innerHTML = '<span class="ok">Connection successful.</span> Response: ' + esc(t.slice(0, 80)); })
        .catch(function (e) { out.innerHTML = '<span class="bad">Failed: ' + esc(e.message) + '</span>'; });
    });
  }

  function confirmModal(title, body, confirmLabel, fn) {
    var m = openModal('<h2>' + esc(title) + '</h2><p>' + esc(body) + '</p>' +
      '<div class="modal__actions"><button class="btn btn--ghost" data-act="close-modal">Cancel</button>' +
      '<button class="btn btn--primary" data-act="do-confirm">' + esc(confirmLabel) + '</button></div>');
    m.querySelector('[data-act="do-confirm"]').addEventListener('click', function () { m.remove(); fn(); });
  }

  /* ------------------------------ interaction ---------------------------- */

  function bind() {
    document.addEventListener('click', function (e) {
      var el = e.target.closest('[data-act]');
      if (!el) return;
      var act = el.dataset.act;

      switch (act) {
        case 'intro': introModal(); break;
        case 'brand':
          if (state.view !== 'home') {
            if (state.view === 'test') {
              confirmModal('Leave the assessment?', 'Your progress is saved in this browser. You can resume later.', 'Save & exit', function () {
                clearInterval(timerId); saveSession(); state.view = 'home'; render();
              });
              return;
            }
            state.view = 'home';
            render();
          }
          window.scrollTo({ top: 0 });
          break;
        case 'start': startSession(); break;
        case 'resume':
          state.session = loadSession();
          state.view = 'test';
          clearInterval(timerId);
          timerId = setInterval(tick, 1000);
          render();
          break;
        case 'quit':
          confirmModal('Leave the assessment?', 'Your progress is saved in this browser. You can resume later from the home page.', 'Save & exit', function () {
            clearInterval(timerId); saveSession(); state.view = 'home'; render();
          });
          break;
        case 'answer': {
          var id = el.dataset.id;
          answer(id, parseInt(el.dataset.i, 10));
          render();
          break;
        }
        case 'skip': {
          var s = state.session;
          skip(s.presented[s.index].id);
          advance();
          break;
        }
        case 'next': advance(); break;
        case 'prev':
          if (state.session.index > 0) {
            state.session.index--;
            state.session.itemShownAt = Date.now();
            saveSession();
            render();
          }
          break;
        case 'jump':
          state.session.index = parseInt(el.dataset.i, 10);
          state.session.itemShownAt = Date.now();
          saveSession();
          render();
          break;
        case 'flag':
          toggleFlag(state.session.presented[state.session.index].id);
          break;
        case 'submit':
          confirmModal('Submit assessment?', 'Unanswered items are scored as incorrect. You cannot change answers after submitting.', 'Submit', finish);
          break;
        case 'print': window.print(); break;
        case 'ai-settings': aiSettingsModal(); break;
        case 'ai-debrief': runDebrief(); break;
        case 'explain': runExplain(el.dataset.id); break;
        case 'review-filter':
          state.reviewFilter = el.dataset.f;
          render();
          break;
        case 'close-modal': el.closest('.modal').remove(); break;
        case 'theme': applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); break;
        case 'how': document.getElementById('how').scrollIntoView({ behavior: 'smooth' }); break;
      }
    });

    document.addEventListener('submit', function (e) {
      if (e.target.id === 'chatForm') {
        e.preventDefault();
        var input = e.target.querySelector('#chatInput');
        var q = input.value.trim();
        if (!q) return;
        input.value = '';
        runAsk(q);
      }
    });

    document.addEventListener('keydown', function (e) {
      if (state.view !== 'test' || !state.session) return;
      var tag = (e.target.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      var s = state.session;
      var item = s.presented[s.index];
      if (e.key >= '1' && e.key <= '4') {
        answer(item.id, parseInt(e.key, 10) - 1);
        render();
      } else if (e.key === 'ArrowRight') {
        advance();
      } else if (e.key === 'ArrowLeft') {
        if (s.index > 0) { s.index--; s.itemShownAt = Date.now(); saveSession(); render(); }
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFlag(item.id);
      }
    });

    window.addEventListener('beforeunload', function (e) {
      if (state.view === 'test' && state.session) {
        saveSession();
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  function advance() {
    var s = state.session;
    if (s.index < s.presented.length - 1) {
      s.index++;
      s.itemShownAt = Date.now();
      saveSession();
      render();
      return;
    }
    if (s.presented.length < TOTAL_ITEMS) {
      nextItem();
      s.index = s.presented.length - 1;
      s.itemShownAt = Date.now();
      saveSession();
      render();
      return;
    }
    confirmModal('Submit assessment?', 'You have reached the end of the ' + TOTAL_ITEMS + ' adaptive items. Unanswered items are scored as incorrect.', 'Submit', finish);
  }

  /* --------------------------------- init -------------------------------- */

  function init() {
    var theme = 'light';
    try {
      theme = localStorage.getItem(THEME_KEY) || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    } catch (e) { }
    applyTheme(theme);
    state.history = loadHistory();
    state.reviewFilter = 'all';
    bind();
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
