/* ============================================================================
 * Cortexa — AI layer
 * ----------------------------------------------------------------------------
 *  • Bring-your-own-key (BYOK) integration with any OpenAI-compatible API
 *    (OpenAI, Azure, Groq, Together, Ollama, LM Studio, vLLM …) and with
 *    Anthropic's Messages API.
 *  • The key is stored ONLY in this browser (localStorage) and is never sent
 *    anywhere except the provider you configure. Nothing is transmitted
 *    until you press an AI button.
 *  • Every AI feature has a deterministic offline fallback ("Insight Engine")
 *    so the product is fully functional without any API key.
 * ==========================================================================*/
(function (root) {
  'use strict';

  var CFG_KEY = 'cortexa.ai.cfg';
  var DEFAULTS = {
    provider: 'openai',           // 'openai' | 'anthropic' | 'local'
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    key: '',
    remember: false,              // persist key across sessions
    temperature: 0.6
  };

  var cfg = load();

  function load() {
    var c = Object.assign({}, DEFAULTS);
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        c.provider = saved.provider || c.provider;
        c.baseUrl = saved.baseUrl || c.baseUrl;
        c.model = saved.model || c.model;
        c.temperature = typeof saved.temperature === 'number' ? saved.temperature : c.temperature;
        c.remember = !!saved.remember;
        if (c.remember && saved.key) c.key = saved.key;
      }
    } catch (e) { /* storage unavailable — run in-memory only */ }
    return c;
  }

  function persist() {
    try {
      var out = {
        provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.model,
        temperature: cfg.temperature, remember: cfg.remember
      };
      if (cfg.remember) out.key = cfg.key;
      localStorage.setItem(CFG_KEY, JSON.stringify(out));
    } catch (e) { /* ignore */ }
  }

  function getConfig() { return Object.assign({}, cfg); }

  function setConfig(next) {
    cfg = Object.assign({}, cfg, next || {});
    persist();
    return getConfig();
  }

  function clearKey() { cfg.key = ''; persist(); }

  function isConfigured() {
    if (cfg.provider === 'local') return true;
    return !!(cfg.key && cfg.baseUrl && cfg.model);
  }

  /* ------------------------------ provider calls ------------------------ */

  function endpointFor(c) {
    var base = (c.baseUrl || '').replace(/\/+$/, '');
    if (c.provider === 'anthropic') return base + '/v1/messages';
    if (c.provider === 'local') return base + '/v1/chat/completions';
    return base + '/chat/completions';
  }

  function headersFor(c) {
    var h = { 'Content-Type': 'application/json' };
    if (c.provider === 'anthropic') {
      h['x-api-key'] = c.key;
      h['anthropic-version'] = '2023-06-01';
    } else if (c.key) {
      h['Authorization'] = 'Bearer ' + c.key;
    }
    return h;
  }

  /**
   * Single-turn / multi-turn chat call. Resolves with the assistant's text.
   * @param {Array<{role:string,content:string}>} messages
   * @param {{signal?:AbortSignal, maxTokens?:number}} opts
   */
  function chat(messages, opts) {
    opts = opts || {};
    var c = getConfig();
    if (!isConfigured()) return Promise.reject(new Error('AI is not configured. Add an API key in AI settings.'));

    var body, url;
    if (c.provider === 'anthropic') {
      url = endpointFor(c);
      var sys = messages.filter(function (m) { return m.role === 'system'; }).map(function (m) { return m.content; }).join('\n\n');
      body = {
        model: c.model,
        max_tokens: opts.maxTokens || 1400,
        temperature: c.temperature,
        messages: messages.filter(function (m) { return m.role !== 'system'; }).map(function (m) {
          return { role: m.role, content: [{ type: 'text', text: m.content }] };
        })
      };
      if (sys) body.system = sys;
    } else {
      url = endpointFor(c);
      body = {
        model: c.model,
        temperature: c.temperature,
        max_tokens: opts.maxTokens || 1400,
        messages: messages.map(function (m) { return { role: m.role, content: m.content }; })
      };
      if (c.provider === 'local') {
        // most local runtimes ignore sampling params but accept them
        delete body.max_tokens;
        body.stream = false;
      }
    }

    return fetch(url, {
      method: 'POST',
      headers: headersFor(c),
      body: JSON.stringify(body),
      signal: opts.signal
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var msg = 'AI request failed (' + res.status + ')';
          try { var j = JSON.parse(t); msg = (j.error && j.error.message) || msg; } catch (e) { }
          throw new Error(msg);
        });
      }
      return res.json();
    }).then(function (json) {
      var text = '';
      if (json && json.content && json.content.length) {
        text = json.content.map(function (p) { return p.text || ''; }).join('\n');
      } else if (json && json.choices && json.choices.length) {
        var m = json.choices[0].message || {};
        text = m.content || (json.choices[0].text || '');
      }
      if (!text) throw new Error('The AI provider returned an empty response.');
      return text;
    });
  }

  /* --------------------------- report context build --------------------- */

  function fmtMs(ms) {
    if (!ms) return '0s';
    return (ms / 1000).toFixed(1) + 's';
  }

  /** Compact, privacy-conscious summary of the report that is sent to the model. */
  function buildContext(report, domainMeta, missedItems) {
    var lines = [];
    lines.push('CORTEXA COGNITIVE ASSESSMENT REPORT');
    lines.push('Estimated IQ-style index: ' + report.iq + ' (confidence interval ' + report.ci[0] + '-' + report.ci[1] + ', percentile ' + report.percentile + 'th)');
    lines.push('Ability estimate theta=' + report.theta + ', standard error of measurement +/-' + report.semIq + ' IQ points');
    lines.push('Items: ' + report.correct + '/' + report.answered + ' correct (' + Math.round(report.accuracy * 100) + '%), ' + report.unanswered + ' unanswered, ' + report.alpha + ' internal consistency (Cronbach alpha)');
    lines.push('Median response time: ' + fmtMs(report.engagement.medianRtMs) + ', engagement index ' + report.engagement.index + '/100');
    lines.push('');
    lines.push('DOMAIN SCORES (pct = accuracy, loading = correlation with total score = general-ability contribution):');
    report.domains.forEach(function (d) {
      var meta = domainMeta[d.key] || { name: d.key, icon: '', desc: '' };
      lines.push('- ' + meta.name + ': ' + d.correct + '/' + d.total + ' (' + Math.round(d.pct * 100) + '%), domain index ' + d.iq + ', loading r=' + d.loading + ', mean ' + fmtMs(d.meanRtMs) + ' per item, ' + (meta.desc || ''));
    });
    if (report.engagement.flags.length) {
      lines.push('');
      lines.push('RESPONSE-QUALITY NOTES:');
      report.engagement.flags.forEach(function (f) { lines.push('- [' + f.level + '] ' + f.text); });
    }
    if (missedItems && missedItems.length) {
      lines.push('');
      lines.push('ITEMS THE TESTEE MISSED (question, their answer, correct answer, explanation):');
      missedItems.slice(0, 12).forEach(function (m) {
        lines.push('- [' + m.domain + '/' + (m.tier === 3 ? 'hard' : m.tier === 2 ? 'medium' : 'easy') + '] ' + m.q);
        lines.push('  testee answer: ' + (m.chosenText || 'not answered') + ' | correct: ' + m.correctText);
        lines.push('  explanation: ' + m.why);
      });
    }
    return lines.join('\n');
  }

  var SYSTEM_PROMPT = [
    'You are the senior psychometrician and cognitive coach inside Cortexa, a professional cognitive assessment app.',
    'You receive a machine-generated assessment report (IQ-style index, confidence interval, percentile, domain subscores, reliability, response-quality flags) plus the items the testee missed.',
    'Your job:',
    '1) Explain the result in plain, precise language — what the index means, what the confidence interval means, and what the domain scores reveal about the cognitive profile.',
    '2) Name the two most important limitations (never inflate the score; never present it as a clinical diagnosis).',
    '3) Give a concrete, prioritised training plan: specific drill types, weekly structure, and how to practise under time pressure.',
    '4) Answer follow-up questions about the report, and about the items the testee missed, in a teaching tone.',
    'Never diagnose, never claim clinical validity, never recommend a person to a specific job or education track based on this score.',
    'Format: use short markdown headings (###), bullets, and **bold** for key numbers. Be specific to THIS report — no generic filler.'
  ].join('\n');

  /* ------------------------------- AI features --------------------------- */

  /** Full personalised debrief + study plan. */
  function debrief(report, domainMeta, missedItems) {
    var ctx = buildContext(report, domainMeta, missedItems);
    var userMsg = [
      'Here is my assessment report:',
      '',
      ctx,
      '',
      'Please write my personal assessment debrief. Include:',
      '### What your score means (with the confidence interval and percentile spelled out)',
      '### Your cognitive profile (interpret each domain, including where it is above/below your average)',
      '### Two important caveats for this result',
      '### Your 4-week training plan (weekly focus, specific drill types, time-pressure practice)',
      '### Three next steps to do in the next 48 hours'
    ].join('\n');

    if (!isConfigured()) {
      return Promise.resolve({ text: offlineInsight(report, domainMeta), source: 'offline', title: 'Insight Engine report' });
    }
    return chat([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userMsg }
    ], { maxTokens: 1600 }).then(function (text) {
      return { text: text, source: 'ai', title: 'AI debrief' };
    });
  }

  /** Coach chat about the report / missed items. */
  function ask(question, report, domainMeta, missedItems, history) {
    var ctx = buildContext(report, domainMeta, missedItems);
    var msgs = [{ role: 'system', content: SYSTEM_PROMPT }];
    (history || []).slice(-6).forEach(function (m) {
      msgs.push({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content });
    });
    msgs.push({
      role: 'user',
      content: 'Assessment report for context:\n' + ctx + '\n\n---\nMy question: ' + question
    });
    return chat(msgs, { maxTokens: 1000 }).then(function (text) {
      return { text: text, source: 'ai', title: 'AI coach' };
    });
  }

  /** Explains a single item in teaching mode. */
  function explainItem(item, report, domainMeta) {
    var ctx = buildContext(report, domainMeta, []);
    var userMsg = [
      'Assessment context:',
      ctx,
      '',
      'Explain this item in teaching mode:',
      'Item [' + item.id + ', ' + item.domain + ', difficulty b=' + item.b + ', discrimination a=' + item.a + ']: ' + item.q,
      'Options: ' + item.options.map(function (o, i) { return String.fromCharCode(65 + i) + ') ' + o; }).join('  '),
      'Correct answer: ' + item.options[item.key],
      'Official explanation: ' + item.why,
      '',
      'Give: (1) the reasoning principle being tested, (2) a step-by-step derivation, (3) why each distractor is tempting but wrong, (4) a rule of thumb to remember. Keep it tight.'
    ].join('\n');
    return chat([{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userMsg }], { maxTokens: 900 })
      .then(function (text) { return { text: text, source: 'ai', title: 'Item analysis' }; });
  }

  /* ---------------------------- offline insight engine -------------------- */

  /**
   * Deterministic, data-driven narrative used when no API key is configured.
   * It reads the same report object as the AI path, so the content stays
   * consistent with the numbers on screen.
   */
  function offlineInsight(report, domainMeta) {
    var d = report.domains;
    var strongest = d[0], weakest = d[d.length - 1];
    var sName = domainMeta[strongest.key] ? domainMeta[strongest.key].name : strongest.key;
    var wName = domainMeta[weakest.key] ? domainMeta[weakest.key].name : weakest.key;
    var spread = Math.round((strongest.pct - weakest.pct) * 100);
    var out = [];

    out.push('### What your score means');
    out.push('Your estimated index is **' + report.iq + '** (' + report.ci[0] + '–' + report.ci[1] + '), placing you at the **' + report.percentile + 'th percentile**.');
    out.push('The interval is the key detail: a ' + report.ci[1] + '-point spread means the true value could reasonably sit anywhere inside it, so small differences from another result are noise. Overall you answered **' + report.correct + ' of ' + report.answered + '** items correctly (' + Math.round(report.accuracy * 100) + '%), with internal consistency of ' + report.alpha + ' (Cronbach alpha).');
    out.push('');
    out.push('### Your cognitive profile');
    out.push('- **Strongest: ' + sName + '** — ' + Math.round(strongest.pct * 100) + '% correct across ' + strongest.total + ' items, with a general-ability loading of r = ' + strongest.loading + '.');
    out.push('- **Relative weakest: ' + wName + '** — ' + Math.round(weakest.pct * 100) + '% correct (loading r = ' + weakest.loading + ').');
    out.push('- Your profile is ' + (spread >= 40 ? 'strongly uneven — a specialist profile rather than a generalist one' : spread >= 20 ? 'moderately uneven — your stronger domains are genuinely ahead of your weaker ones' : 'even — you performed consistently across all six domains') + ' (' + spread + ' point spread).');
    out.push('');
    out.push('### Two important caveats');
    out.push('1. This is a short-form, self-administered screening measure. It estimates ability far more reliably from the pattern of responses than from a single score, and the confidence interval above is the honest boundary of what it can tell us.');
    out.push('2. ' + (report.engagement.flags.length
      ? report.engagement.flags[0].text
      : 'Median response time was ' + fmtMs(report.engagement.medianRtMs) + ', and the engagement index was ' + report.engagement.index + '/100 — within expected bounds for a valid sitting.'));
    out.push('');
    out.push('### Your 4-week training plan');
    out.push('- **Week 1 — ' + wName + ':** 20 focused minutes daily. ' + (domainMeta[weakest.key] ? domainMeta[weakest.key].train : 'Work through targeted drills on this domain.'));
    out.push('- **Week 2 — speed on ' + sName + ':** keep your strongest domain sharp with timed sets (target 45 seconds per item) so it stays a source of confidence under pressure.');
    out.push('- **Week 3 — interleaving:** mix domains in one session instead of blocking them; interleaved practice reliably improves transfer to unfamiliar items.');
    out.push('- **Week 4 — full mock test:** complete a 30-item adaptive session under the full time limit, then compare domain subscores against this report.');
    out.push('');
    out.push('### Three next steps in the next 48 hours');
    out.push('1. Re-read the explanations for every item you missed and rewrite each rule in your own words.');
    out.push('2. Do one 20-minute block on your weakest domain before bed tonight.');
    out.push('3. Sleep 7+ hours and retake the assessment in 5+ days to see whether the interval narrows.');
    out.push('');
    out.push('> Configure an AI provider in **AI settings** to replace this offline analysis with a fully personalised, conversational debrief.');
    return out.join('\n');
  }

  /* --------------------------- markdown-lite renderer --------------------- */

  function mdToHtml(md) {
    var esc = String(md == null ? '' : md)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    var inline = function (t) {
      return t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`(.+?)`/g, '<code>$1</code>')
        .replace(/(^|\s)\*([^*\n]+)\*/g, '$1<em>$2</em>');
    };
    var lines = esc.split('\n');
    var html = '', para = [], list = null, listType = null, quote = [];

    function flushPara() {
      if (para.length) { html += '<p>' + inline(para.join(' ')) + '</p>'; para = []; }
    }
    function flushList() {
      if (list && list.length) { html += '<' + listType + '>' + list.join('') + '</' + listType + '>'; }
      list = null; listType = null;
    }
    function flushQuote() {
      if (quote.length) { html += '<blockquote>' + inline(quote.join(' ')) + '</blockquote>'; quote = []; }
    }
    function flushAll() { flushPara(); flushList(); flushQuote(); }

    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) { flushAll(); return; }

      var h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flushAll();
        var level = Math.min(4, h[1].length + 2);
        html += '<h' + level + '>' + inline(h[2]) + '</h' + level + '>';
        return;
      }
      if (/^&gt;\s?/.test(line)) {
        flushPara(); flushList();
        quote.push(line.replace(/^&gt;\s?/, ''));
        return;
      }
      var ul = line.match(/^[-*•]\s+(.*)$/);
      if (ul) {
        flushPara(); flushQuote();
        if (listType !== 'ul') { flushList(); listType = 'ul'; list = []; }
        list.push('<li>' + inline(ul[1]) + '</li>');
        return;
      }
      var ol = line.match(/^(\d+)[.)]\s+(.*)$/);
      if (ol) {
        flushPara(); flushQuote();
        if (listType !== 'ol') { flushList(); listType = 'ol'; list = []; }
        list.push('<li>' + inline(ol[2]) + '</li>');
        return;
      }
      flushList(); flushQuote();
      para.push(line);
    });
    flushAll();
    return html;
  }

  var API = {
    getConfig: getConfig,
    setConfig: setConfig,
    clearKey: clearKey,
    isConfigured: isConfigured,
    chat: chat,
    debrief: debrief,
    ask: ask,
    explainItem: explainItem,
    offlineInsight: offlineInsight,
    buildContext: buildContext,
    mdToHtml: mdToHtml,
    DEFAULTS: DEFAULTS
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.CX_AI = API;
})(typeof window !== 'undefined' ? window : globalThis);
