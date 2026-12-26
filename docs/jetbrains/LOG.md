# JetBrains tool use: what really happened

The record behind [`AI_SHOWCASE.md`](../../AI_SHOWCASE.md) and the Tooling Explanation of the submission. Only things
that were done are listed. A selection of the screenshots is in `screenshots/`; summaries of WebStorm's inspection
exports are in `inspections/` (`before.txt`, `after.txt`, `after-node.txt`, `final.txt`); the Air session's briefs,
plan and reports are in `air-sessions/`.

## Who drove the IDE

The owner authorised the agent (Claude Code) to operate WebStorm on his remote Windows desktop on 2026-12-09. The
agent drives the real WebStorm window with screenshots, mouse clicks and key presses. Code edits that are not IDE
refactorings or the Air session's work were typed by the agent outside the IDE, in the project WebStorm had open.
`AI_SHOWCASE.md` says this plainly.

## 2026-12-09

| Step | Tool | Result |
|---|---|---|
| Baseline commit `e1542ba` | git, outside the IDE | The game as built before any JetBrains tool touched it. |
| First launch | WebStorm 2026.3.1 | User agreement accepted for the owner (authorised). Data sharing: Don't Send. 30-day trial started with no login. Project opened and trusted. Windows firewall prompt declined. Defender exclusion offer declined. |
| Code \| Inspect Code, whole project, Project Default profile | WebStorm | **93 findings.** Export: `inspections/before.txt`. |
| Triage and fixes | agent, outside the IDE | Real findings fixed: British/American spelling in player-facing text, dead `freshId` option in `markup.js`, exception used as control flow in `serve.mjs`, JSDoc that did not match the real call, two ignored promises, CSS zero units, grammar. |
| Refactor \| Rename, 5 times | WebStorm | `formatMetres` -> `formatMeters` (18 usages, with the refactoring preview), `METRES_PER_POINT` -> `METERS_PER_POINT` (5), `METRES_PER_SCREEN` -> `METERS_PER_SCREEN` (4), `$` -> `byId` in `main.js` (82) and `board.js` (12). |
| Inspect Code again | WebStorm | **60 findings** (export `inspections/after.txt`, taken before a second small round of fixes, which removed 3 more). Left on purpose: 13 "unused CSS selector" (the classes are built in JS strings), 16 spelling (hex literals, proper names), 21 unresolved Node/CDP names (Node.js coding assistance not switched on yet), 2 test-only window handles, 2 `http://` localhost links, 3 style notes. |
| Commits `8b6e875` (25 files) and `3edbfaf` (`.gitattributes`) | WebStorm commit window | First commits made from the IDE. The IDE added its own `.idea` project files to git. |
| Run `start` and `test` from `package.json` | WebStorm run configurations | Local server started in the Run window; `npm test`: 88 pass, exit code 0. Stored as project files later the same day (see below). |
| Settings \| Languages & Frameworks \| JavaScript Runtime: "Coding assistance for Node.js" on | WebStorm | The IDE wrote `.idea/jsLibraryMappings.xml`. `process`, `Buffer` and the `node:` imports now resolve. |
| Run configurations stored as project files | WebStorm, Run/Debug Configurations dialog | `start` and `test` (npm) ticked "Store as project file"; new JavaScript Debug configuration `game in Chrome` (`http://127.0.0.1:8080/`, "Ensure breakpoints are detected when loading scripts"). The IDE wrote `.idea/runConfigurations/*.xml`. |
| Debugger session on the running game | WebStorm JavaScript debugger attached to its own Chrome window | Question: in a real browser, is the sub-frame input compensation (`leadFor`, `src/main.js:417`) on the same clock as the frame loop, or does it sit on its 0 / 50 ms clamp? Line breakpoint in the `pointerdown` handler (`main.js:433`), Evaluate Expression, Smart Step Into `leadFor`, then the breakpoint turned into a non-suspending "Evaluate and log" breakpoint and more clicks during the run. Five samples read off the screen (one suspended, four logged; a fifth logged line had scrolled half out of view): event-to-frame gap 13.3 to 21.4 ms, lead 17.3 to 25.4 ms, none clamped. **No code change needed.** Screenshots `webstorm-08` to `webstorm-12`. |
| Second finding from the same session | WebStorm debugger (breakpoint in the Start button handler, `main.js:564`, Evaluate `sinceMode()`) | A Start click that "did nothing" was explained: the title screen had been idle 15 s, so the demo had just begun, and the first press only closes the demo (by design, with a 0.4 s guard). On a fresh title screen one click starts the run (`game.mode` = "title", `sinceMode()` = 5.3 s). No change made. |
| Inspect Code, third run | WebStorm | **40 findings** (export `inspections/after-node.txt`). The 17 unresolved Node names are gone. Left: 13 unused CSS selectors (built in JS strings), 16 spelling, 4 Chrome DevTools Protocol fields in `tools/smoke.mjs`, 2 test-only handles, 2 localhost `http://` links, 3 style notes. Screenshot `webstorm-13`. |
| Commit `3ca8b55` (4 files) | WebStorm commit window | The IDE-written run configurations and library mapping. |
| Air: Agents | WebStorm, Air plugin | Air found the Claude CLI on this machine ("Terminal: CLI available"). A session was created with the Daily Challenge brief (`air-sessions/01-daily-challenge.prompt.txt`). The owner answered Claude Code's "trust this folder?" question himself. The brief Air had queued was lost at that question, so the agent switched the session to plan mode (Shift+Tab; the session had opened in the owner's default mode) and pasted the same brief. The session (Claude Code 2.1.337, Opus 5.5) read 17 files and returned a 318-line plan: `air-sessions/01-daily-challenge.plan.md`. **It found a real bug the tests had missed (B1):** all five drills share one random stream and FLICK and SYNC draw from it on every hit, so the same seed gives different TRACK, RADAR and SYNC drills to players who play differently. The README's `?seed=` head-to-head claim was false. Confirmed by the agent in `src/run.js` and `src/drills/flick.js`. It also listed five smaller bugs (B2 to B6). The owner approved the plan in the session himself ("Yes, and use auto mode"). |
| Air: the agent implements its plan | WebStorm, Air session (Claude Code, Opus 5.5) | Second brief: `air-sessions/02-implement.prompt.txt` (implement steps 1 to 8 with the B1, B2 and B3 fixes, write the fairness test first and see it fail, no commit). The session changed 17 files (+580, -55) in about six minutes, saw its fairness test fail on the old code (`seed 42: TRACK path`) and pass after the fix, and ran `npm test` (102 pass) and `npm run smoke` (37 checks pass). Its report, with what it did differently from the plan and what it is unsure about: `air-sessions/02-implement.report.md`. |
| Review of the Air agent's work | the driving agent, outside Air | Read the whole diff of the source files, re-ran `npm test` (102 pass) and `npm run smoke --shots` (37 checks pass), looked at the new screenshots (title with the switch at 1366x768, daily result, daily board page, phone title). No changes requested. Not checked by a person: how FLICK feels with the new spawn area; the switch with a screen reader or outside Chrome. |
| Commit `637cd48` (17 files) | WebStorm commit window | "Add the daily challenge and make a seed give everyone the same drills". Screenshot `webstorm-14`. |
| Air: the score cap (B4) | WebStorm, same Air session | The owner chose B4 to be fixed and left B5 and B6. Third brief: `air-sessions/03-score-cap.prompt.txt`. The session wrote a test that fails on the old code (`the run just saved is on the board`), then `pruneEntries` and `mergeImport`: earlier days make room first, today's runs stay, the run just saved always keeps its place, and an import says what did not fit. `npm test` 110 pass, `npm run smoke` 37 checks pass. Report: `air-sessions/03-score-cap.report.md`. Screenshot `webstorm-15`. |
| Review and commit `c153b10` (6 files) | the driving agent, then the WebStorm commit window | Source diff read, both suites re-run outside the session (110 pass, 37 checks pass). No changes requested. |
| Inspect Code, fourth run, on the final code | WebStorm | **46 findings** (export `inspections/final.txt`). New since the third run: 3 grammar hints on the phrase "best first" in JSDoc (left: it is the intended wording), 3 more hex-literal spellings in tests, 1 more long-sentence note in the README. One fewer unused symbol (`rows` on the board view is used now). Nothing that needed a code change. |

Verified by the agent after the first round: `npm test` 88 pass; `npm run smoke` 29 checks pass. After the daily challenge: 102 pass; 37 checks pass. After the score cap: 110 pass; 37 checks pass.

## Not done yet

- B5 (sound change from another tab not applied) and B6 (DST edge) from the Air plan: listed, not fixed, by the
  owner's choice.
- A person has not played the new build yet.
- Junie: not installed. Installing it means accepting the JetBrains AI terms, which nobody has agreed to.

## 2026-12-26: version two, on the owner's home computer

WebStorm 2026.3.2 was installed on 2026-12-25 from download.jetbrains.com. The owner accepted the user agreement and
logged in himself, and allowed the agent to operate the WebStorm window while he was away from the computer. As before,
code edits that are not named as IDE steps were typed by the agent outside the IDE, in the project WebStorm had open.

| Step | Tool | Result |
|---|---|---|
| Commit `1fbbcba` (59 files) | WebStorm commit window | Version two exactly as Claude Code wrote it in a terminal, before WebStorm looked at it. 260 tests pass. |
| Inspect Code, whole project, Project Default profile | WebStorm | **374 findings** (`inspections/version-two-before.txt`, screenshot 16). 160 are in the older files of this folder. False alarms: 19 CSS "errors" (variables that scripts set, all with a fallback), 31 "unused" CSS selectors (built in JS strings), `pathLength` on an SVG element, 5 deliberate bit operations. |
| New JavaScript Debug configuration `scripted race in Chrome` | typed by the agent as a copy of `game in Chrome`, run in WebStorm | Opens the game with the simulated player, so a whole race runs under the debugger without a person. |
| Debugger, non-suspending "Evaluate and log" breakpoint with a condition (`phase === 'drill'`) at `src/main.js:253` | WebStorm | Logged the gap on the game screen, the gap sent to the board and the true gap. 387 samples: sent against true, median 4 m, nine of ten within 28 m, worst 213 m, five samples with the other climber as the leader (screenshot 17). Cause: the player's height was sent as drawn, the rival's as it is, and the board smooths both again. |
| Fix | the agent; the call in `src/main.js` was changed with Replace in the WebStorm editor | True heights for both, a jump of 25 m or more is sent at once (`createTicker` in `src/live.js`), the shout over the gap agrees with the number under it, and the plate "YOU PASSED ..." is drawn in front of the mast in SNAP. New tests failed first: seed 42, nine frames of ten within 36 m, at worst 117 m, 16 frames with another leader. |
| The same breakpoint after the fix, now reading the real message | WebStorm | 396 samples: never more than 1 m from the true gap (screenshot 18). |
| Refactor, Rename on `defences` | WebStorm | Canceled at the preview: 3 code references found, ten files use the name. |
| Replace in Files, `defence` to `defense`, preserve case, `*.js, *.mjs, *.html, *.css` | WebStorm | All spellings changed in one step, tests pass. |
| Optimize Imports in `src/board.js` | WebStorm | Removed the unused `ceilingOf` and restyled the block. The old style was put back by hand. |
| "Coding assistance for Node.js" on | WebStorm settings | The unresolved Node names are gone (34 unresolved references became 7). More test files are type-checked now, so the notes on argument types went from 17 to 47. |
| Other real findings | the agent | Unused export `RACERS`, 12 JSDoc notes where the comment did not match the function, return types without `null`, grammar and long sentences in the README. |
| Inspect Code after the fixes | WebStorm | **346 findings** (`inspections/version-two-after.txt`). Left on purpose: the false alarms above; 194 spelling notes, of which the 49 in the game, its tests and the main documents are hex numbers, technical words and names; type notes on short test fixtures. |
| Commit `8c3ce9b` (19 files) | WebStorm commit window | "Make both screens show the same race" (screenshot 19). `npm test` 262 pass, `npm run smoke` 75 checks pass. |

Not done in this round: no Air session was run on version two. Nobody has played the code after `1fbbcba` by hand; the
owner played version two the day before.
