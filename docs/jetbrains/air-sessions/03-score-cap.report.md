B4 is fixed. When the board is over 500 scores, the lowest runs from earlier days now go first, and a run just saved always keeps its place on the board. `npm test` and `npm run smoke` both pass, nothing is committed, and B5 and B6 are untouched.

**Files changed:**
- `src/leaderboard.js`: new `pruneEntries` and `mergeImport`. `addEntry`, `mergeEntries` and `saveEntries` take an optional time, and `parseImport` no longer caps the file.
- `src/markup.js`: new `importText`, which builds the staff-panel line after an import.
- `src/main.js`: saving passes the current time in; the import uses `mergeImport` and `importText`.
- `test/leaderboard.test.mjs`, `test/view.test.mjs`: the new tests.
- `README.md`: one line under Known limits.

**The new test failed first.** `cap: a new low run of today survives a full board of earlier days` failed on the old code with `AssertionError [ERR_ASSERTION]: the run just saved is on the board`. After the fix it passes.

**`npm test`:**
```
ℹ tests 110
ℹ pass 110
ℹ fail 0
```
The new tests cover:
- earlier days giving up their lowest runs first;
- today's daily runs kept by their date;
- today alone over the cap: today loses its lowest run, never the one just saved;
- old callers that pass no time;
- saving and loading a board that is over the cap;
- an import of 600 rows, with its counts and a repeat import;
- the import status text.

**`npm run smoke`, run once on port 58194:**
```
[smoke] real-input scores: 80/100/86/100/43 ceiling 8180
[smoke] soak: 3 runs in 37s, ceilings 9220, 7660, 8700; JS heap 1.8 MB -> 1.5 MB
[smoke] PASSED: 37 checks
exit 0
```

**Where I did something different from the brief:**
1. **`saveEntries` was a second place that cut by score.** It also cut the list to the 500 best before storing, so it now uses the same rule.
2. **The two rules can clash; the saved run wins.** If today alone is over the cap and the new run is today's lowest, "drop today's lowest" would contradict "the player always sees a place". The run just saved always stays, and today's next-lowest other run goes instead.
3. **The default time is the newest run's time, not the clock.** You asked for `addEntry` to stay pure, so when no time is passed, the day of the newest run counts as today. That keeps old callers and loading of stored data working. `main.js` always passes `Date.now()` when saving and importing.
4. **Daily runs are protected by their date only.** A daily run from yesterday that was saved just after midnight is not protected, unless it is the run being saved, as your rule says.
5. **The import message wording changed.** It is now, for example: "Read 600 scores from the file: 489 added, 0 already on the board. 111 scores left out to stay within 500 (111 from the file, 0 from the board), lowest from earlier days first; today's runs are kept." It also counts scores that were already on the board and had to make room, because an import can push those out too.
6. **One of my tests was set up wrong at first.** It added "yesterday's" run with `addEntry`, which keeps the run being added, so it couldn't show yesterday's run being dropped. I changed the setup to use `mergeEntries`; no assertion was weakened.
7. **The README now describes the 500-score limit,** which it never mentioned before.

**What I'm not sure about:**
- **No browser test for import:** the smoke test never imports a file or fills the board, so the new status line has only been checked by unit tests, not on screen.
- **Importing can push out scores already on the board:** a large backup can drop low scores from earlier days that were stored in the browser. That happened before as well, and the status line now says how many.
- **Today's runs can push out good older scores:** protecting today means a busy day can drop older runs that scored higher. That is what you asked for, but it shrinks the ALL-TIME list's history.
- **Two tabs saving at once** can still both work from the same stored list. That race was there before and this change doesn't affect it.