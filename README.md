# Cortexa — Adaptive Cognitive Assessment

A computerised adaptive cognitive screening battery with **real psychometrics**: 2PL IRT
item calibration, Bayesian (EAP) ability estimation, maximum-information item selection,
a 95 % confidence interval on every score, reliability and response-quality diagnostics —
plus an optional **AI debrief and coach** and a fully redesigned interface.

> Educational screening tool. Not a clinically validated, standardised or diagnostic IQ
> instrument, and not suitable for medical, legal, educational-placement or employment
> decisions.

---

## What changed in v3

| Area | Before | Now |
|---|---|---|
| Items | 30 flat questions, random order | **90 calibrated items** (6 domains × 3 difficulty tiers) with IRT parameters |
| Administration | fixed order | **computerised adaptive test** — the next item is chosen for maximum Fisher information at your current ability estimate |
| Scoring | `IQ = 70 + 60 × pct` | **2PL IRT + EAP (Bayesian)** → `IQ = 100 + 15θ`, with posterior SD → **95 % CI**, percentile, standard error of measurement |
| Reliability | not reported | **Cronbach’s α**, per-domain α, test-information curve, domain↔total **general-ability loadings** |
| Validity | none | straight-lining detection, rushing detection, engagement index, speed/accuracy analysis, difficulty-band accuracy |
| Reporting | score + bars | bell curve with percentile band, radar profile, information curve, difficulty × accuracy chart, response-time scatter, score history |
| AI | none | **BYOK AI debrief**, AI coach chat, AI item teaching mode, plus a deterministic **offline Insight Engine** that works with no key |
| UI | neumorphic single page | new design system, sticky adaptive-test rail, dashboard report, dark mode, a11y, print/PDF |

---

## Quick start

```bash
# 1. serve the app (recommended — required for AI calls from the browser)
python3 -m http.server 4173      # → http://localhost:4173

# 2. or just open the single-file build
open "Cortexa — IQ Assessment.html"
```

### npm scripts

```bash
npm run build       # bundle index.html + assets → "Cortexa — IQ Assessment.html"
npm test            # psychometric engine validation (39 checks)
npm run test:e2e    # headless-Chrome end-to-end run (29 checks)
npm run check       # syntax + engine tests
```

---

## Project layout

```
index.html                     app shell (development entry point)
assets/css/app.css             design system (tokens, components, print, dark mode)
assets/js/data.js              item bank: 90 items + domain metadata + blueprint
assets/js/engine.js            IRT/EAP engine, CAT selection, reliability, validity
assets/js/charts.js            dependency-free SVG charts
assets/js/ai.js                BYOK provider layer + offline Insight Engine
assets/js/app.js               UI controller, session state, persistence
build.js                       inliner → "Cortexa — IQ Assessment.html" (single file)
tests/engine.test.js           engine + item-bank validation
tests/ai.test.js               AI provider adapter validation (mocked provider)
tests/e2e.js                   full browser flow via Chrome DevTools Protocol
```

---

## The measurement model

**Item response function (2PL)**

```
P(correct | θ) = 1 / (1 + e^(−a·(θ − b)))
```

* `b` — item difficulty (location). The bank spans −1.4 (very easy) to +1.4 (very hard).
* `a` — item discrimination (1.0 – 1.7). How sharply the item separates weaker from stronger testees.

**Ability estimation (EAP)**

Ability is re-estimated after **every** answer:

```
posterior(θ) ∝ prior(θ) · Π Pᵤ(θ)·(1−Pᵢ(θ))¹⁻ᵤ      prior = N(0, 1.5²)
θ̂ = E[θ | responses]         SE = SD[θ | responses]
```

* `θ̂ = 0` ⇒ index 100, `θ̂ = 1` ⇒ index 115 (mean 100, SD 15 reference).
* Percentile = Φ(θ̂) — the share of the population below the estimate.
* 95 % CI = index ± 1.96 × 15 × SE(θ).

**Adaptive item selection**

1. Pick the domain furthest behind its quota (5 items per domain → balanced coverage).
2. Inside it, choose the unused item with the **maximum Fisher information**
   `I(θ) = a²·P(1−P)` at the current θ̂.

Result: the test spends its items where they actually discriminate, so the estimate is
sharper than a fixed form of the same length, and a strong testee really does see harder
items (verified in `tests/engine.test.js`: mean administered `b` = 1.01 for a θ = 1.2
testee vs 0.14 bank average).

**Validation results** (40 simulated testees per ability level, `npm test`)

| True θ | True index | Mean absolute error | 95 % CI coverage |
|---|---|---|---|
| −1.5 | 78 | 4.9 pts | 100 % |
| −0.8 | 88 | 4.3 pts | 100 % |
| 0.0 | 100 | 3.8 pts | 100 % |
| +0.8 | 112 | 2.6 pts | 100 % |
| +1.5 | 123 | 3.5 pts | 100 % |

---

## AI integration (bring your own key)

Open **AI settings** in the header, or from the report. Supported providers:

| Provider | Base URL (default) | Notes |
|---|---|---|
| OpenAI-compatible | `https://api.openai.com/v1` | OpenAI, Groq, Together, OpenRouter, Azure, LM Studio, vLLM… |
| Anthropic | `https://api.anthropic.com` | Messages API, `x-api-key` header |
| Local runtime | `http://localhost:11434` | Ollama / LM Studio — no key required |

**Privacy model**

* The key is stored in `localStorage` **only if** you tick *Remember the key on this device*;
  otherwise it lives in memory for the session.
* Nothing is transmitted until you press **Generate debrief**, ask the coach, or request an
  item explanation.
* The payload is a compact summary of *your own* report (index, interval, domain scores,
  reliability, response-quality flags) plus the items you missed. Nothing else.
* Sessions, history and preferences never leave the browser.

**AI features**

1. **Debrief** — personal interpretation of your index and interval, cognitive profile,
   two caveats, a 4-week training plan and three next steps.
2. **Coach** — a chat grounded in your report; ask *"why is my spatial score low?"*.
3. **Item teaching mode** — per item: the principle being tested, a step-by-step derivation,
   why each distractor is tempting, and a rule of thumb.

**Without a key** the built-in **Insight Engine** generates a data-driven debrief from the
same report object (it quotes your real numbers, not templates), so the feature never
dead-ends.

---

## Administering the assessment

* 30 adaptive items · 30 minutes · 6 domains · keyboard shortcuts `1-4`, `←/→`, `F`.
* Items can be skipped and revisited; flagged items are marked gold in the question map.
* The session auto-saves every 5 seconds and can be resumed from the home page.
* The report contains: index + label, percentile, 95 % CI, ± SEM, reliability (α), precision
  rating, engagement index, response-quality flags, domain profile with loadings, information
  curve, difficulty-band accuracy, response-time scatter and a full item review.
* **Print / PDF** produces a clean, header-free report layout.

---

## Extending the item bank

Add rows to `assets/js/data.js`:

```js
['L16', 'L', 2, 0.10, 1.40, 'Question text?',
  ['Option A', 'Option B', 'Option C', 'Option D'], 1,   // index of the correct option
  'Explanation shown in the item review.']
//   id   domain  tier  b (difficulty)  a (discrimination)
```

Guidance: `b ≈ −1.3` (easy), `≈ 0` (medium), `≈ +1.1` (hard); `a` between 1.0 and 1.7.
Run `npm test` afterwards — it validates option counts, key ranges, explanation quality,
duplicate detection and difficulty spread.

---

## License

MIT. Cortexa is an independent educational project and is not affiliated with, endorsed by,
or derived from any commercial psychological test.
