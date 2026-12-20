'use strict';

(function () {
  // 0 · CONSTANTS + STORAGE (all guarded — no uncaught paths)
  const STORE_KEY = 'cadence-lock.profile.v1';
  const HISTORY_KEY = 'cadence-lock.history.v1';
  const SECRET_KEY = 'cadence-lock.secret.v1';
  const UNLOCK_FLOOR = 0.75;            // 75% similarity to unlock
  const MIN_PASS_LEN = 4;
  const ROUNDS_REQUIRED = 3;

  function safeLoad(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed === null ? null : parsed;
    } catch (err) { return null; }
  }
  function safeSave(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* storage full/blocked */ }
  }
  function safeRemove(key) {
    try { localStorage.removeItem(key); } catch (err) { /* no-op */ }
  }

  // 1 · DOM REFERENCES (guarded — the app degrades silently, never throws)
  const $ = (id) => document.getElementById(id);
  const els = {
    badge: $('status-badge'),
    panelEnroll: $('panel-enroll'),
    panelVerify: $('panel-verify'),
    enrollForm: $('enroll-form'),
    enrollInput: $('enroll-input'),
    enrollFeedback: $('enroll-feedback'),
    rounds: $('enroll-rounds'),
    verifyForm: $('verify-form'),
    verifyInput: $('verify-input'),
    statMean: $('stat-mean'),
    statDate: $('stat-date'),
    tolerance: $('tolerance'),
    toleranceValue: $('tolerance-value'),
    modeStrict: $('mode-strict'),
    modeNormalized: $('mode-normalized'),
    cadenceTrack: $('cadence-track'),
    cadenceAvg: $('cadence-avg'),
    verdict: $('verdict'),
    vaultSecret: $('vault-secret'),
    secretText: $('secret-text'),
    saveSecret: $('save-secret'),
    simulateImpostor: $('simulate-impostor'),
    toggleEnrollVis: $('toggle-enroll-vis'),
    toggleVerifyVis: $('toggle-verify-vis'),
    historyList: $('history-list'),
    clearProfile: $('clear-profile'),
    reenroll: $('reenroll'),
    toastRegion: $('toast-region'),
  };

  if (!els.enrollInput || !els.verifyInput) return; // page structure broken — bail clean

  // 2 · STATE
  let profile = loadProfile();          // { text, perPos:[{mean,min,max,n}], createdAt }
  let enrollState = { text: null, gapsByRound: [] };
  let liveStamps = [];                 // performance.now() per typed char (verify input)
  let lastAttempt = null;              // { gaps, similarity, passed, mode } for slider re-scoring
  let history = loadHistory();
  let toastTimer = 0;

  function loadProfile() {
    const p = safeLoad(STORE_KEY);
    return p && Array.isArray(p.perPos) ? p : null;
  }
  function loadHistory() {
    const h = safeLoad(HISTORY_KEY);
    return Array.isArray(h) ? h : [];
  }

  // 3 · INPUT HYGIENE — paste block, repeat block, backspace resync
  function isPrintableKey(ev) {
    return ev && (ev.key === ' ' || (ev.key && ev.key.length === 1));
  }

  /**
   * Keep the timestamp array in lockstep with the actual text content.
   * Any `input` event (backspace, forward-delete, select-all+delete, IME)
   * truncates or refills stamps so stamps[i] always belongs to char i.
   */
  function resync(inputEl, stamps) {
    const wanted = inputEl.value.length;
    if (stamps.length > wanted) return stamps.slice(0, wanted);   // pop from the end
    return stamps; // fills (typing) are handled at stamp time
  }

  function gapsFrom(stamps) {
    const out = [];
    for (let i = 1; i < stamps.length; i++) out.push(stamps[i] - stamps[i - 1]);
    return out;
  }

  function attachHygiene(inputEl, getStamps, setStamps) {
    inputEl.addEventListener('paste', (ev) => {
      ev.preventDefault();
      toast('PASTE BLOCKED — rhythm must be typed, not dropped in.', 'error');
    });
    inputEl.addEventListener('keydown', (ev) => {
      if (ev.repeat) return;                  // ignore auto-repeat entirely
      if (!isPrintableKey(ev)) return;        // Shift/Backspace/etc. never stamp
      setStamps(getStamps().concat([performance.now()]));
    });
    inputEl.addEventListener('input', () => {
      setStamps(resync(inputEl, getStamps())); // backspace-safe lockstep
    });
  }

  // Enrollment field has its own stamp buffer per round (reset on submit)
  let enrollStamps = [];
  attachHygiene(els.enrollInput, () => enrollStamps, (s) => { enrollStamps = s; });

  // Live field stamps persist while typing (verify uses them for bars + score)
  attachHygiene(els.verifyInput, () => liveStamps, (s) => { liveStamps = s; });

  // 4 · ENROLLMENT — 3 rounds → per-position gap statistics
  function submitRound() {
    const text = els.enrollInput.value;
    if (text.length < MIN_PASS_LEN) {
      setEnrollFeedback('PASSPHRASE TOO SHORT — MINIMUM ' + MIN_PASS_LEN + ' CHARACTERS.', false);
      return;
    }
    const gaps = gapsFrom(enrollStamps);
    if (gaps.length === 0) {
      setEnrollFeedback('NO RHYTHM CAPTURED — TYPE THE PASSPHRASE (PASTE IS BLOCKED).', false);
      return;
    }
    if (enrollState.text !== null && text !== enrollState.text) {
      setEnrollFeedback('ROUND TEXT MUST MATCH ROUND 1 — TRY AGAIN FROM ROUND ' +
        (enrollState.gapsByRound.length + 1) + '.', false);
      enrollStamps = [];
      return;
    }
    if (enrollState.text === null) enrollState.text = text;
    enrollState.gapsByRound.push(gaps);
    enrollStamps = [];
    els.enrollInput.value = '';
    markRoundDone(enrollState.gapsByRound.length);

    if (enrollState.gapsByRound.length >= ROUNDS_REQUIRED) {
      finishEnrollment();
    } else {
      setEnrollFeedback('ROUND ' + enrollState.gapsByRound.length + ' CAPTURED — NOW ROUND ' +
        (enrollState.gapsByRound.length + 1) + '.', true);
      els.enrollInput.focus();
    }
  }

  function finishEnrollment() {
    const width = enrollState.gapsByRound[0].length;
    const perPos = [];
    for (let i = 0; i < width; i++) {
      const samples = enrollState.gapsByRound.map((g) => g[i]).filter((n) => Number.isFinite(n));
      const sum = samples.reduce((a, b) => a + b, 0);
      perPos.push({
        mean: sum / samples.length,
        min: Math.min.apply(null, samples),
        max: Math.max.apply(null, samples),
        n: samples.length,
      });
    }
    const allMeans = perPos.map((p) => p.mean);
    profile = {
      text: enrollState.text,
      perPos: perPos,
      overallMean: allMeans.length ? allMeans.reduce((a, b) => a + b, 0) / allMeans.length : 0,
      createdAt: new Date().toISOString(),
    };
    safeSave(STORE_KEY, profile);
    enrollState = { text: null, gapsByRound: [] };
    enterVerifyMode();
    toast('RHYTHM PROFILE ENROLLED — ' + profile.perPos.length + ' GAPS TRACKED.', 'info');
  }

  function setEnrollFeedback(msg, ok) {
    els.enrollFeedback.textContent = msg;
    els.enrollFeedback.style.color = ok ? 'var(--accent-3)' : 'var(--accent)';
  }
  function markRoundDone(n) {
    const items = els.rounds ? els.rounds.children : [];
    for (let i = 0; i < items.length; i++) {
      items[i].classList.toggle('done', i < n);
      items[i].classList.toggle('active', i === n);
    }
  }

  function enterVerifyMode() {
    els.panelEnroll.hidden = true;
    els.panelVerify.hidden = false;
    if (els.verifyInput) els.verifyInput.value = '';
    liveStamps = [];
    lastAttempt = null;
    renderCadence([]);
    if (els.verdict) els.verdict.className = 'verdict';
    syncSecretVault(false);
    if (els.statMean) els.statMean.textContent = Math.round(profile.overallMean) + ' ms';
    if (els.statDate) els.statDate.textContent = new Date(profile.createdAt).toLocaleDateString('en-IN');
    if (els.badge) {
      els.badge.textContent = 'PROFILE ACTIVE — READY';
      els.badge.classList.add('ready');
    }
    renderHistory();
    els.verifyInput.focus();
  }

  function medianOf(nums) {
    if (!nums.length) return 1;
    const sorted = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  // 5 · SCORING — strict-ms & normalized modes
  function scoreAttempt(actualGaps, tolMs, mode) {
    if (!profile || !actualGaps.length) return { similarity: 0, perGap: [] };
    const perGap = [];
    const expected = profile.perPos;
    const count = Math.min(actualGaps.length, expected.length);
    const actualMed = medianOf(actualGaps) || 1;
    const expMed = medianOf(expected.map((e) => e.mean)) || 1;
    const speedRatio = actualMed / expMed; // >1 means typing slower than profile, <1 means faster
    for (let i = 0; i < count; i++) {
      const exp = expected[i].mean;
      const strictScore = Math.max(0, 1 - Math.abs(actualGaps[i] - exp) / Math.max(tolMs, 1));
      let s;
      if (mode === 'normalized') {
        // Scale attempt tempo to match profile tempo, and never score harsher than Strict ms
        const scaledActual = actualGaps[i] / (speedRatio || 1);
        const normScore = Math.max(0, 1 - Math.abs(scaledActual - exp) / Math.max(tolMs, exp * 0.45, 1));
        s = Math.max(strictScore, normScore);
      } else {
        s = strictScore;
      }
      perGap.push({ i: i, expected: exp, actual: actualGaps[i], s: s });
    }
    const similarity = perGap.length
      ? (perGap.reduce((a, b) => a + b.s, 0) / perGap.length) * 100
      : 0;
    return { similarity: similarity, perGap: perGap };
  }

  // 6 · LIVE CADENCE BARS (expected ▮ vs actual ▮ per character)
  function renderCadence(liveGaps) {
    const track = els.cadenceTrack;
    if (!track) return;
    track.classList.toggle('is-idle', !liveGaps.length);
    if (els.cadenceAvg) {
      const expAvg = profile && profile.perPos.length
        ? Math.round(profile.perPos.reduce((a, b) => a + b.mean, 0) / profile.perPos.length) + ' ms'
        : '—';
      const actAvg = liveGaps.length
        ? Math.round(liveGaps.reduce((a, b) => a + b, 0) / liveGaps.length) + ' ms'
        : '—';
      els.cadenceAvg.textContent = 'Expected avg: ' + expAvg + ' · Actual avg: ' + actAvg;
    }
    const frag = document.createDocumentFragment();
    if (liveGaps.length) {
      // Clamp outlier pauses at 700ms so one slow key doesn't squash normal bars
      const rawMax = Math.max(applyMax(liveGaps), applyMaxExp());
      const scale = Math.max(320, Math.min(700, rawMax));
      const width = profile ? profile.perPos.length : liveGaps.length;
      const chars = (els.verifyInput && els.verifyInput.value) || (profile && profile.text) || '';
      for (let i = 0; i < width; i++) {
        const expMs = profile && profile.perPos[i] ? profile.perPos[i].mean : 0;
        const actMs = liveGaps[i];
        const beat = document.createElement('div');
        beat.className = 'beat';

        const barExp = document.createElement('div');
        barExp.className = 'beat-bar';
        barExp.style.height = barHeight(expMs, scale) + 'px';
        const barAct = document.createElement('div');
        barAct.className = 'beat-bar actual' + (actMs !== undefined ? gapClass(expMs, actMs) : '');
        barAct.style.height = barHeight(actMs === undefined ? 0 : actMs, scale) + 'px';
        if (actMs === undefined) barAct.style.visibility = 'hidden';

        const label = document.createElement('span');
        label.className = 'beat-label';
        const ch = chars[i + 1];
        label.textContent = ch ? (ch === ' ' ? '␣' : ch) : String(i + 1);

        const ms = document.createElement('span');
        ms.className = 'beat-ms';
        ms.textContent = actMs === undefined ? '·' : Math.round(actMs) + 'ms';

        const pair = document.createElement('div');
        pair.style.display = 'flex';
        pair.style.gap = '3px';
        pair.style.alignItems = 'flex-end';
        pair.style.height = '110px';
        pair.style.justifyContent = 'center';
        pair.appendChild(barExp);
        pair.appendChild(barAct);

        beat.appendChild(pair);
        beat.appendChild(label);
        beat.appendChild(ms);
        frag.appendChild(beat);
      }
    }
    track.replaceChildren(frag);
  }
  function applyMax(arr) { let m = 0; for (const v of arr) m = Math.max(m, v || 0); return m; }
  function applyMaxExp() {
    if (!profile) return 0;
    let m = 0; for (const p of profile.perPos) m = Math.max(m, p.mean); return m;
  }
  function barHeight(ms, scale) {
    if (!Number.isFinite(ms) || ms < 0 || scale <= 0) return 3;
    return Math.max(3, Math.min(110, (ms / scale) * 110));
  }
  function gapClass(expMs, actMs) {
    const tol = els.tolerance ? Number(els.tolerance.value) : 150;
    return Math.abs(actMs - expMs) <= tol ? ' match' : '';
  }

  // 7 · VERIFICATION FLOW
  function submitVerify() {
    if (!profile) return;
    const text = els.verifyInput.value;
    const gaps = gapsFrom(liveStamps);
    if (text.length < MIN_PASS_LEN || gaps.length === 0) {
      showVerdict(null, false, 'TYPE THE FULL PASSPHRASE TO AUTHENTICATE.');
      return;
    }
    const tolMs = els.tolerance ? Number(els.tolerance.value) : 150;
    const mode = els.modeNormalized && els.modeNormalized.checked ? 'normalized' : 'strict';

    if (text !== profile.text) {
      lastAttempt = null;
      showVerdict(null, false, 'TEXT MISMATCH — RHYTHM IS ONLY JUDGED ON THE ENROLLED PASSPHRASE.', gaps, tolMs, mode, true);
      pushHistory(0, false);
      return;
    }
    const result = scoreAttempt(gaps, tolMs, mode);
    const passed = result.similarity >= UNLOCK_FLOOR * 100;
    lastAttempt = { gaps: gaps, result: result, mode: mode, tolMs: tolMs, passed: passed };
    showVerdict(result, passed, null, gaps, tolMs, mode);
    pushHistory(result.similarity, passed);
    if (els.badge) {
      els.badge.textContent = passed ? 'UNLOCKED' : 'DENIED';
      els.badge.classList.toggle('ready', passed);
    }
    syncSecretVault(passed);
  }

  function syncSecretVault(unlocked) {
    if (!els.vaultSecret) return;
    els.vaultSecret.hidden = !unlocked;
    if (unlocked && els.secretText) {
      const saved = safeLoad(SECRET_KEY);
      els.secretText.value = typeof saved === 'string'
        ? saved
        : 'Access granted — your private vault note is protected by your typing cadence.';
    }
  }

  function simulateImpostor() {
    if (!profile || !profile.perPos.length) return;
    els.verifyInput.value = profile.text;
    let t = performance.now();
    const stamps = [t];
    for (let i = 0; i < profile.perPos.length; i++) {
      const exp = profile.perPos[i].mean;
      // Alternate rushed bursts and awkward pauses so BOTH raw ms and relative shape fail
      const factor = (i % 2 === 0) ? (0.3 + Math.random() * 0.2) : (2.2 + Math.random() * 1.4);
      const jitter = Math.max(25, exp * factor + (i % 2 ? 120 : 0));
      t += jitter;
      stamps.push(t);
    }
    liveStamps = stamps;
    renderCadence(gapsFrom(liveStamps));
    submitVerify();
    toast('Simulated impostor attempt with mismatched cadence.', 'info');
  }

  function showVerdict(result, passed, note, gaps, tolMs, mode, isTextMismatch) {
    const box = els.verdict;
    if (!box) return;
    box.className = 'verdict show ' + (passed ? 'pass' : 'fail');

    const head = document.createElement('div');
    head.className = 'verdict-head';
    const title = document.createElement('h3');
    title.textContent = passed ? 'Unlocked — Rhythm Verified'
      : (isTextMismatch ? 'Denied — Text Mismatch' : 'Denied');
    const simEl = document.createElement('span');
    simEl.className = 'sim';
    simEl.textContent = result ? Math.round(result.similarity) + '%' : '—';
    head.append(title, simEl);

    const detail = document.createElement('p');
    const parts = [];
    if (note) parts.push(note);
    if (result) {
      parts.push(mode === 'normalized' ? 'Normalized' : 'Strict ms');
      if (mode === 'strict') parts.push('Tolerance ±' + Math.round(tolMs || 0) + ' ms');
      parts.push('Pass floor ' + Math.round(UNLOCK_FLOOR * 100) + '%');
    }
    detail.textContent = parts.join(' · ');
    box.replaceChildren(head, detail);

    if (result && result.perGap.length) {
      const table = document.createElement('div');
      table.className = 'gap-grid';

      const hdr = document.createElement('div');
      hdr.className = 'gap-row gap-hdr';
      ['#', 'Expected', 'Actual', 'Match'].forEach((lbl) => {
        const s = document.createElement('span');
        s.textContent = lbl;
        hdr.appendChild(s);
      });
      table.appendChild(hdr);

      for (const g of result.perGap.slice(0, 8)) {
        const row = document.createElement('div');
        row.className = 'gap-row';
        const c1 = document.createElement('span'); c1.textContent = String(g.i + 1);
        const c2 = document.createElement('span'); c2.textContent = Math.round(g.expected) + ' ms';
        const c3 = document.createElement('span'); c3.textContent = Math.round(g.actual) + ' ms';
        const c4 = document.createElement('span');
        const ok = g.s >= UNLOCK_FLOOR;
        c4.className = 'gap-pill ' + (ok ? 'ok' : 'low');
        c4.textContent = (ok ? 'OK ' : 'Low ') + Math.round(g.s * 100) + '%';
        row.append(c1, c2, c3, c4);
        table.appendChild(row);
      }
      if (result.perGap.length > 8) {
        const more = document.createElement('div');
        more.className = 'gap-more';
        more.textContent = '+' + (result.perGap.length - 8) + ' more intervals';
        table.appendChild(more);
      }
      box.appendChild(table);
    }
  }

  function pushHistory(similarity, passed) {
    history.unshift({ t: Date.now(), sim: Math.round(similarity), pass: passed });
    history = history.slice(0, 5);
    safeSave(HISTORY_KEY, history);
    renderHistory();
  }

  function renderHistory() {
    const list = els.historyList;
    if (!list) return;
    const frag = document.createDocumentFragment();
    if (!history.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No attempts yet.';
      frag.appendChild(li);
    } else {
      for (const h of history) {
        const li = document.createElement('li');
        const when = document.createElement('span');
        when.className = 'h-time';
        when.textContent = new Date(h.t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        const verdictEl = document.createElement('span');
        verdictEl.className = 'h-' + (h.pass ? 'pass' : 'fail');
        verdictEl.textContent = h.pass ? 'UNLOCKED' : 'DENIED';
        const score = document.createElement('span');
        score.className = 'h-score ' + (h.pass ? 'pass' : 'fail');
        score.textContent = h.sim + '%';
        li.appendChild(when);
        li.appendChild(verdictEl);
        li.appendChild(score);
        frag.appendChild(li);
      }
    }
    list.replaceChildren(frag);
  }

  // 8 · TOLERANCE SLIDER + MODE SWITCH (re-scores last attempt live)
  function onToleranceInput() {
    const v = els.tolerance ? Number(els.tolerance.value) : 150;
    if (els.toleranceValue) els.toleranceValue.textContent = '±' + v + ' ms';
    if (lastAttempt) {
      const re = scoreAttempt(lastAttempt.gaps, v, lastAttempt.mode);
      const passed = re.similarity >= UNLOCK_FLOOR * 100;
      showVerdict(re, passed, 'Tolerance adjusted — live re-scored.', lastAttempt.gaps, v, lastAttempt.mode);
      if (els.badge) {
        els.badge.textContent = passed ? 'UNLOCKED' : 'DENIED';
        els.badge.classList.toggle('ready', passed);
      }
      syncSecretVault(passed);
    }
  }
  function onModeChange() {
    if (lastAttempt) {
      const v = els.tolerance ? Number(els.tolerance.value) : 150;
      const mode = els.modeNormalized && els.modeNormalized.checked ? 'normalized' : 'strict';
      const re = scoreAttempt(lastAttempt.gaps, v, mode);
      const passed = re.similarity >= UNLOCK_FLOOR * 100;
      lastAttempt = { gaps: lastAttempt.gaps, result: re, mode: mode, tolMs: v, passed: passed };
      showVerdict(re, passed, null, lastAttempt.gaps, v, mode);
      if (els.badge) {
        els.badge.textContent = passed ? 'UNLOCKED' : 'DENIED';
        els.badge.classList.toggle('ready', passed);
      }
      syncSecretVault(passed);
    }
    renderCadence(gapsFrom(liveStamps)); // recolor bars under the new mode
  }

  // 9 · RESET PATHS
  function clearProfile() {
    safeRemove(STORE_KEY);
    safeRemove(HISTORY_KEY);
    safeRemove(SECRET_KEY);
    profile = null;
    history = [];
    liveStamps = [];
    lastAttempt = null;
    enrollState = { text: null, gapsByRound: [] };
    markRoundDone(0);
    if (els.enrollFeedback) els.enrollFeedback.textContent = '';
    if (els.verifyInput) els.verifyInput.value = '';
    if (els.enrollInput) els.enrollInput.value = '';
    if (els.secretText) els.secretText.value = '';
    els.panelVerify.hidden = true;
    els.panelEnroll.hidden = false;
    if (els.badge) {
      els.badge.textContent = 'Enrollment Required';
      els.badge.classList.remove('ready');
    }
    if (els.verdict) els.verdict.className = 'verdict';
    syncSecretVault(false);
    renderHistory();
    toast('Profile, history, and vault note cleared.', 'info');
    els.enrollInput.focus();
  }
  function reenroll() {
    // Re-enroll keeps Attempt History and Vault Note, just records 3 fresh rounds
    safeRemove(STORE_KEY);
    profile = null;
    liveStamps = [];
    lastAttempt = null;
    enrollState = { text: null, gapsByRound: [] };
    markRoundDone(0);
    if (els.enrollFeedback) els.enrollFeedback.textContent = 'Record 3 new rounds (history & vault note preserved).';
    if (els.verifyInput) els.verifyInput.value = '';
    if (els.enrollInput) els.enrollInput.value = '';
    els.panelVerify.hidden = true;
    els.panelEnroll.hidden = false;
    if (els.badge) {
      els.badge.textContent = 'Re-enrolling';
      els.badge.classList.remove('ready');
    }
    if (els.verdict) els.verdict.className = 'verdict';
    syncSecretVault(false);
    toast('Re-enrolling — history and vault note kept.', 'info');
    els.enrollInput.focus();
  }

  // 10 · TOASTS (aria-live region, self-dismissing)
  function toast(msg, kind) {
    if (!els.toastRegion) return;
    const t = document.createElement('div');
    t.className = 'toast' + (kind ? ' ' + kind : '');
    t.textContent = msg;
    els.toastRegion.appendChild(t);
    window.setTimeout(function () { if (t.parentNode) t.remove(); }, 3600);
  }

  // 11 · BOOT
  function boot() {
    if (els.enrollForm) {
      els.enrollForm.addEventListener('submit', (ev) => { ev.preventDefault(); submitRound(); });
    }
    if (els.verifyForm) {
      els.verifyForm.addEventListener('submit', (ev) => { ev.preventDefault(); submitVerify(); });
    }
    if (els.tolerance) els.tolerance.addEventListener('input', onToleranceInput);
    if (els.modeStrict) els.modeStrict.addEventListener('change', onModeChange);
    if (els.modeNormalized) els.modeNormalized.addEventListener('change', onModeChange);
    if (els.clearProfile) els.clearProfile.addEventListener('click', clearProfile);
    if (els.reenroll) els.reenroll.addEventListener('click', reenroll);
    if (els.simulateImpostor) els.simulateImpostor.addEventListener('click', simulateImpostor);
    if (els.saveSecret && els.secretText) {
      els.saveSecret.addEventListener('click', () => {
        safeSave(SECRET_KEY, els.secretText.value);
        toast('Vault note saved locally.', 'info');
      });
    }
    function bindVis(btn, input) {
      if (!btn || !input) return;
      btn.addEventListener('click', () => {
        const masked = input.type === 'text';
        input.type = masked ? 'password' : 'text';
        btn.textContent = masked ? 'Show' : 'Hide';
      });
    }
    bindVis(els.toggleEnrollVis, els.enrollInput);
    bindVis(els.toggleVerifyVis, els.verifyInput);

    const morphEl = $('brand-morph');
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (morphEl && !reduced) {
      const phrases = [
        'Keystroke rhythm authenticator',
        'Biometric timing verification',
        'Local browser cadence vault'
      ];
      let pi = 0;
      window.setInterval(() => {
        morphEl.classList.add('is-morphing');
        window.setTimeout(() => {
          pi = (pi + 1) % phrases.length;
          morphEl.textContent = phrases[pi];
          morphEl.classList.remove('is-morphing');
        }, 350);
      }, 3600);
    }

    const themeBtn = $('theme-toggle');
    const savedTheme = safeLoad('cadence-lock.theme.v1');
    function applyTheme(dark) {
      document.documentElement.dataset.theme = dark ? 'dark' : '';
      if (themeBtn) themeBtn.setAttribute('aria-checked', String(dark));
      safeSave('cadence-lock.theme.v1', dark ? 'dark' : 'light');
    }
    if (savedTheme === 'dark') applyTheme(true);
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const dark = document.documentElement.dataset.theme !== 'dark';
        const rect = themeBtn.getBoundingClientRect();
        document.documentElement.style.setProperty('--tx', (rect.left + rect.width / 2) + 'px');
        document.documentElement.style.setProperty('--ty', (rect.top + rect.height / 2) + 'px');
        if (document.startViewTransition && !reduced) {
          document.startViewTransition(() => applyTheme(dark));
        } else {
          applyTheme(dark);
        }
      });
    }

    els.verifyInput.addEventListener('input', () => {
      renderCadence(gapsFrom(liveStamps));
      if (els.verdict && els.verdict.classList.contains('show')) els.verdict.className = 'verdict';
    });

    if (profile) enterVerifyMode();
    else els.enrollInput.focus();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
