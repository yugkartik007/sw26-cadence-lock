# CadenceLock

A small keystroke rhythm authenticator built with vanilla HTML, CSS, and JS. Instead of only checking *what* passphrase you type, it checks *how* you type it by measuring the time between each keypress.

Live demo: https://yugkartik007.github.io/sw26-cadence-lock/

![Enrollment](screenshots/enroll.png)
![Verification and cadence bars](screenshots/verify.png)
![Paste block and input hygiene](screenshots/paste-block.png)

Demo video: [screenshots/demo.mov](screenshots/demo.mov)

## What it does

- **Enrollment:** Type a passphrase 3 times in a row. It averages the gaps between keys and saves the profile in `localStorage`.
- **Verification:** Type the passphrase again and it compares your live timing against the saved profile, giving a match percentage and an Unlocked/Denied result (75% threshold).
- **Tolerance slider:** Adjusts how strict the timing check is (from ±50ms to ±500ms). Dragging it re-scores your last attempt right away.
- **Modes & history:** Includes both Strict Millisecond mode and Normalized mode (tempo-scaled relative rhythm), plus a list of your last 5 attempts.
- **Extras:** Includes a `Simulate Impostor` button, a `Protected Vault Note` revealed only when unlocked, `Hide/Show` passphrase toggles, and a Light/Dark Glass theme switch.
- **Input checks:** Blocks pasting into the inputs, ignores held-down key repeats (`event.repeat`), and handles Backspace cleanly.

## Running locally

Just open `index.html` in any browser. No build step or packages needed.

## How the timing & scoring work

- **Keeping timestamps synced (`resync` and `attachHygiene` in `script.js`):**
  Every time a printable key is pressed (and `ev.repeat` is false), `performance.now()` gets pushed to `enrollStamps` or `liveStamps`. Modifier keys like Shift don't pass `isPrintableKey()`, so holding Shift doesn't add a fake timestamp. Whenever `input` fires (including after hitting Backspace), `resync(inputEl, stamps)` slices the timestamp array down to `inputEl.value.length`. So if you type 5 letters, hit Backspace twice, and then hold Shift + a capital letter, the array drops from 5 to 3 on the Backspaces, ignores Shift, and only stamps when the capital letter is typed.

- **Scoring & tolerance (`scoreAttempt` in `script.js`):**
  In strict mode, each key gap is scored as `max(0, 1 - Math.abs(actual - expected) / tolMs)`.
  For example, if the saved gap is 200ms and you type 300ms (a 100ms difference):
  - At the default ±150ms tolerance, that gap scores `1 - 100/150 = 0.33` (33%).
  - Moving the tolerance slider changes `tolMs` directly—tightening it to ±100ms drops that gap to 0, while widening it to ±250ms raises it to 0.60 (60%)—and `onToleranceInput()` re-runs `scoreAttempt()` on the last attempt so you see the score and bar colors update immediately.

## How I built it

1. Started with the keystroke capture (`performance.now()` on keydown) and input guards so pasting, held-down key repeats, and modifier keys don't corrupt the timing array.
2. Built the 3-pass enrollment flow, averaged the inter-key gaps into a profile, and saved it to `localStorage`.
3. Added live verification with per-key breakdown bars, tolerance slider re-scoring, Strict ms vs Normalized modes, and recent attempt history.
4. Added `Simulate Impostor`, the protected vault note, and the light/dark glass UI.

## Issues & bugs I ran into

- **Normalized mode scoring stricter than Strict ms:** My first normalized formula penalized small pauses too harshly at normal typing speeds, so a rhythm that passed in Strict ms failed in Normalized. Switched it to compare relative gap ratios against the mean gap so typing faster or slower at the same rhythm still passes.
- **Stale text after switching profiles:** After enrolling a new passphrase, the verify input still held text from the previous profile, and `Re-enroll` and `Clear Profile` felt identical. Separated them so `Re-enroll` keeps the profile name/context ready to re-record while `Clear Profile` wipes `localStorage` and resets all inputs cleanly.
- **Dark mode contrast & header alignment:** The theme toggle and status pill initially broke their container bounds on smaller widths and lost icon contrast in dark mode; fixed the flex wrapping and dark-mode token colors.
