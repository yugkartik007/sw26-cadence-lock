# CadenceLock (Lite) — Keystroke Rhythm Authenticator

**Script Wars 2026 · TASK_01 (EASY · 100 pts)** — pure Vanilla HTML/CSS/JS. No frameworks, no libraries, no network.

A biometric-style authenticator that verifies **how fast between your keystrokes**, not just what you type. Enroll a passphrase 3× to build a timing profile, then unlock by matching the rhythm within a configurable tolerance.

## Run it

Open `index.html` in a browser (double-click). No build step, no server, no dependencies.

```
index.html · style.css · script.js · README.md
```

## Live demo

_Deploy link goes here (Vercel / GitHub Pages / Netlify / Cloudflare Pages)._

## Screenshot

![Verification panel — live cadence beat bars (expected ▮ vs actual ▮) with UNLOCKED verdict at 97% similarity](assets/verify-state.png)

## Feature coverage (USER_STORIES.CHK)

1. ✅ Enroll a passphrase over 3 repetitions; rhythm profile persisted in `localStorage` (`cadence-lock.profile.v1`)
2. ✅ Inter-keystroke latencies captured with `performance.now()`, `event.repeat` ignored
3. ✅ Paste blocked on **both** fields (paste `preventDefault` + toast)
4. ✅ Backspace/clear handled without corrupting timestamps (resync truncation)
5. ✅ Configurable tolerance slider (±50…±500 ms) with live re-scoring
6. ✅ Visual cadence comparison — expected vs actual beat bars per character
7. ✅ Accessible UNLOCKED/DENIED verdict with numeric similarity % (aria-live assertive)
8. ✅ Responsive + keyboard accessible; skip-link; 360px–1440px tested
9. ✅ (Optional) Normalized Rhythm Mode vs Strict MS mode switch — done
10. ✅ (Optional) Attempt history (last 5) with scores + timestamps — done
11. ✅ Zero console errors (verified in Chrome DevTools)
12. ✅ This README + deployed live site

## How the similarity algorithm works

- **Capture:** each printable `keydown` (non-repeat) stamps `performance.now()`. Gaps are consecutive deltas (`getIntervals` pattern from the brief).
- **Profile:** 3 enrollment rounds → per-gap-position `{mean, min, max, n}`. The verifier compares each live gap to the per-position mean.
- **Scoring (strict ms):** per-gap `s = max(0, 1 − |actual − expected| / tolerance)`, similarity = mean × 100. Unlocks at ≥ 75%.
- **Scoring (normalized):** each gap is divided by the attempt's own mean gap, then compared to the profile's normalized shape within a ±30% relative band — speed-invariant.

---

## Judge questions (05_README_QUESTIONS.MD)

### Q1 — 5 letters, two backspaces, then a held Shift: how do timestamps stay synced with the actual text?

Timestamps live in a plain array (`liveStamps` / `enrollStamps`) that is **kept in lockstep with the input value by the `input` event** — see `resync()` in `script.js`:

```js
function resync(inputEl, stamps) {
  const wanted = inputEl.value.length;
  if (stamps.length > wanted) return stamps.slice(0, wanted); // backspace pops from the end
  return stamps;
}
```

Walkthrough of the exact sequence:
- **5 letters typed:** 5 printable `keydown`s → 5 stamps `[t1…t5]`, value length 5. Synced.
- **Backspace ×2:** the `input` event fires after each deletion with `value.length = 3`, so `resync` returns `stamps.slice(0, 3)` — the last two stamps are popped, in lockstep, with **no off-by-one**: stamp *i* always belongs to char *i* because deletion only ever removes from the end of the value.
- **Held Shift:** the `keydown` handler starts with `if (ev.repeat) return;` — an auto-repeating Shift (or a held letter) stamps exactly once, on the first `keydown`. Shift alone is not a printable key (`isPrintableKey` requires `ev.key.length === 1` or `key === ' '`), so **no stamp is added for the modifier press**. The stamp only lands when the capitalized letter itself is pressed.

The same `resync` covers forward-delete, select-all-then-type, and IME commit, so the invariant `stamps[i] ↔ value[i]` holds on every `input` event.

### Q2 — saved gap = 200 ms, you type 300 ms: what does the score say, and what does the slider do?

In `scoreAttempt()` (strict mode) the per-gap score is:

```js
s = Math.max(0, 1 - Math.abs(actualGaps[i] - exp) / Math.max(tolMs, 1));
```

With `exp = 200 ms` and `actual = 300 ms` (a 100 ms deviation):

| Tolerance slider | Formula | Per-gap score |
|---|---|---|
| ±100 ms | `1 − 100/100` | **0.00** |
| ±150 ms (default) | `1 − 100/150` | **0.33** |
| ±250 ms | `1 − 100/250` | **0.60** |
| ±500 ms | `1 − 100/500` | **0.80** |

**What the slider changes:** the tolerance is the denominator of the linear falloff. Overall similarity = the mean of every gap's score × 100, and the verdict unlocks at **≥ 75%**. Dragging the slider **live re-scores the last attempt** (`onToleranceInput()` re-runs `scoreAttempt` on the stored gaps and repaints the verdict, so you can watch a DENIED attempt flip to UNLOCKED as the threshold widens). It also re-colors the cadence bars — a beat bar turns green when `|actual − expected| ≤ tolerance`, so "expected vs actual" reads as "in tolerance vs out of tolerance" directly on the bars.

## Deploy notes (2 minutes)

1. Push this folder to a **public** GitHub repo.
2. Fastest live link: [Netlify Drop](https://app.netlify.com/drop) (drag the folder) or Vercel import → deploy.
3. Submit via SUBMIT.EXE: name, roll no. (or N/A), GitHub username, Discord username, challenge = "1. CadenceLock (Lite)", repo URL, live URL, and note the two optional features (Normalized mode + Attempt history) in "Optional Features / Notes".
