Steps 1–8 are done in the working tree on `main`, including the B1, B2 and B3 fixes. `npm test` and `npm run smoke` both pass. Nothing is committed and `.idea` is untouched.

**Files changed:**
- **New:** `src/daily.js`, `test/daily.test.mjs`
- **Game code:** `src/run.js`, `src/drills/flick.js`, `src/leaderboard.js`, `src/markup.js`, `src/main.js`, `src/board.js`
- **Pages and docs:** `index.html`, `styles.css`, `sw.js`, `README.md`
- **Tests:** `test/helpers.mjs`, `test/core.test.mjs`, `test/leaderboard.test.mjs`, `test/view.test.mjs`, `tools/smoke.mjs`

**The fairness test failed before the fix.** I added `test('run: one seed gives every player the same drills, however they play')` first. On the old code it failed with `AssertionError: seed 42: TRACK path`. The weak and strong bots happened to get the same FLICK targets because both hit the first one. The idle player's second target was about 0.004 off (`[0.94795…, 0.13408…]` vs `[0.94712…, 0.13780…]`), which is B2.

**`npm test` after the changes:**
```
ℹ tests 102
ℹ pass 102
ℹ fail 0
```
The simulated-player tests all passed after the per-drill streams and the FLICK pad change. Nothing was loosened.

**`npm run smoke`, run once on port 53670:**
```
[smoke] real-input scores: 80/100/83/100/41 ceiling 8080
[smoke] soak: 3 runs in 38s, ceilings 8680, 8700, 7660; JS heap 1.8 MB -> 1.5 MB
[smoke] ok: the daily switch starts off and works with Space on focus, the D key and a mouse click
[smoke] ok: the daily switch is still on after a reload, and the title shows the daily list
[smoke] ok: with the daily switch on, the title screen still fits a 1366x768 laptop
[smoke] ok: an explicit ?seed= wins over the daily switch
[smoke] ok: with the switch on, a run is the daily challenge of today's date
[smoke] ok: the result screen says it was the daily challenge and shows the date
[smoke] ok: a daily score is saved with its date and ranked in the daily list
[smoke] ok: the daily score shows on the title and in the DAILY page of the board window
[smoke] ok: no console errors, exceptions or failed requests in any window
[smoke] PASSED: 37 checks
exit 0
```
That is 29 existing checks plus 8 new ones, all passing.

**Where I did something different from the plan:**
1. **All title buttons let go of focus after a mouse or touch click,** not just the new switch. With the B3 fix, a Sound or Staff button that kept focus after a mouse click would have taken the next Space press instead of starting the run. One listener on `#screen-title` handles all of them. Keyboard-made clicks keep focus.
2. **The smoke daily step plays a real-input run, not a bot run.** Bot runs are never daily, as you specified, so I reused the existing `playWithRealInput`. It adds about 90 seconds to the smoke test.
3. **Two smoke changes the plan missed:**
   - Step 8 opened the offline cache by its old name `skill-ceiling-v1`; it now uses `skill-ceiling-v2` and expects at least 28 files.
   - Step 8 now expects 2 stored scores instead of 1, because the daily run runs before it.
4. **Added for testing and display:**
   - `snapshot()` reports `daily` and `dailySwitch`.
   - The board has `window.skillCeilingBoard.view()`.
   - The drill-recording helper `drillLayouts` lives in `test/helpers.mjs`, so both the fairness test and the daily tests use it.
5. **Small extras:**
   - The idle-title midnight check also rolls the normal TODAY list over to the new day; before, that only happened on the next title redraw.
   - A daily run saved after midnight reads "in the 2026-12-09 daily" rather than "in today's daily".
   - `createRun` now stores `seed >>> 0`.

**What I'm not sure about:**
- **Seeds and difficulty:** every existing `?seed=` now gives different drills than before, so mention that in the commit message. The FLICK pad change keeps small targets slightly further from the edges; it passed the tests but hasn't been played by a person.
- **The Staff button:** with B3 fixed, Space or Enter on a Tab-focused Staff button now does nothing; before, it started a run. Opening it still needs the two-second hold or `Shift`+`O`, which I kept on purpose.
- **No real-browser keyboard check:** the switch's Space-on-focus behaviour was tested through DevTools key events. I didn't check it with a screen reader or in a non-Chrome browser.
- **Layout:** the title layout passed the overflow checks at 1080p, 1366x768 and phone size. The smoke test saves screenshots only with `--shots <folder>`, so nobody has looked at the switch.
- **Older versions still open:** a tab running the old code that saves a score turns every stored daily run into a normal one. The README now says to reload every open window after an update. B4, B5 and B6 are untouched.