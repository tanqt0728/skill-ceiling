# AI workflow story: how Skill Ceiling was built with WebStorm and JetBrains Air

This file is the write-up for the "Best AI-Powered Workflow Story" bonus. It says what was done with which tool,
who did it, and where the evidence is. Nothing here is rounded up: the parts that were done outside a JetBrains
tool are named as such, and so are the things that did not work.

## In short

- **The game's first version was not written in a JetBrains tool.** An AI coding agent (Claude, through Claude
  Code in a terminal) wrote it from the owner's brief. That version is commit `e1542ba`.
- **Everything after that, up to commit `4c8cc00`, went through WebStorm 2026.3.1 and JetBrains Air.** WebStorm's inspections, refactorings,
  debugger, run configurations and commit window were used on the real project, and a Claude Code session started
  from **Air inside WebStorm** planned and implemented the game's biggest feature since the first version.
- **Air's plan-mode session found a real bug that 88 passing tests had missed:** the same seed did not give two
  players the same drills. It wrote a failing test for it, fixed it, and built the daily challenge on top.
- **A person decided, an agent drove.** David Tan (the entrant) set the brief, played the game, and gave the
  go-aheads, including the two that only a person may give in the Air session ("trust this folder" and approving
  the plan). The WebStorm window itself was operated by the AI agent with the owner's authorization: it works the real IDE
  through screenshots, mouse clicks and key presses. That is unusual, so it is said here plainly.

## Who did what

| Who | What |
|---|---|
| David Tan, the entrant | The brief (category, booth constraints, originality rules, "claim nothing unverified"). Played the game. Chose the daily challenge as the next feature. Authorised the agent to operate the IDE. Answered Claude Code's trust prompt and approved the Air session's plan himself. Decided which of the listed bugs to fix. |
| Claude Code in a terminal ("the driving agent") | Wrote the first version (`e1542ba`). After that: operated WebStorm, wrote the briefs for the Air session, reviewed and re-tested what the Air session produced, typed the small fixes after the first inspection, wrote this file. |
| WebStorm 2026.3.1 | Inspections, Rename refactorings with preview, run configurations, the JavaScript debugger, the commit window. Every commit after `e1542ba` up to `4c8cc00` was made from its commit window. |
| JetBrains Air (bundled Agents plugin in WebStorm) | Hosted the Claude Code session (Claude Opus) that planned the daily challenge, found the seed bug, implemented both and later fixed the score cap. |
| Junie | **Not used.** Installing it needs the JetBrains AI terms, which the entrant had not accepted. |

## Timeline (all on 2026-12-09)

| Step | Tool | Result | Evidence |
|---|---|---|---|
| First version | Claude Code, terminal | Game, 88 tests, end-to-end test | commit `e1542ba` |
| Inspect Code, whole project | WebStorm | **93 findings** | [`docs/jetbrains/inspections/before.txt`](docs/jetbrains/inspections/before.txt), [screenshot](docs/jetbrains/screenshots/webstorm-01-inspection-before.png) |
| Triage and fixes | driving agent | Real findings fixed: British spelling in player-facing text for a US audience, a dead option, an exception used as control flow, JSDoc that did not match the call, two ignored promises | commit `8b6e875` |
| Refactor, Rename, five times | WebStorm | `formatMetres` to `formatMeters` (18 usages), two constants, `$` to `byId` in two files (94 usages) | [screenshot](docs/jetbrains/screenshots/webstorm-03-refactoring-preview.png) |
| Inspect Code again | WebStorm | **60 findings** | [`after.txt`](docs/jetbrains/inspections/after.txt), [screenshot](docs/jetbrains/screenshots/webstorm-04-inspection-after.png) |
| First commits from the IDE | WebStorm | 25 files, then `.gitattributes` | commits `8b6e875`, `3edbfaf`, [screenshot](docs/jetbrains/screenshots/webstorm-06-committed-from-ide.png) |
| Node.js coding assistance, run configurations stored in the project | WebStorm | `start`, `test`, and a JavaScript Debug configuration `game in Chrome`; **40 findings** on the third inspection | `.idea/runConfigurations/`, `.idea/jsLibraryMappings.xml`, commit `3ca8b55`, [`after-node.txt`](docs/jetbrains/inspections/after-node.txt) |
| Debugger session on the running game | WebStorm | Input timing checked in a real browser, no change needed (story 2) | screenshots [10](docs/jetbrains/screenshots/webstorm-10-debugger-lead-values.png), [12](docs/jetbrains/screenshots/webstorm-12-debugger-logpoint-console.png) |
| Plan the daily challenge | Air session, plan mode | 318-line plan, six existing bugs listed | [`01-daily-challenge.plan.md`](docs/jetbrains/air-sessions/01-daily-challenge.plan.md) |
| Implement it | Air session | 17 files, +580 -55, 14 new tests, 8 new end-to-end checks | [`02-implement.report.md`](docs/jetbrains/air-sessions/02-implement.report.md), commit `637cd48` |
| Fix the score cap | Air session | 8 more tests | [`03-score-cap.report.md`](docs/jetbrains/air-sessions/03-score-cap.report.md), commit `c153b10` |

The full log, including what was left alone on purpose, is [`docs/jetbrains/LOG.md`](docs/jetbrains/LOG.md).

## Story 1: what the inspections changed

The first version passed its own 88 tests and an end-to-end test, so it looked finished. WebStorm's first whole-project
inspection still reported 93 findings. Most were not bugs, and sorting them was the work:

- **Fixed (real):** the player-facing text mixed British and American spelling ("DEAD CENTRE", "metres") in a game
  for a US team's booth; `markup.js` carried an option nothing passed anymore; `serve.mjs` threw an error only to
  catch it two lines later; a JSDoc block described a callback that did not exist; two promises were dropped.
- **Renamed with the IDE, not by search and replace:** `formatMetres` appears in 18 places across source and tests.
  The Rename refactoring with its preview window changed all of them in one step, and the tests passed afterward.
- **Left on purpose, with the reason written down:** 13 "unused CSS selector" warnings (the classes are built in
  JavaScript strings, which the inspection cannot see), spelling warnings on hex literals and font names, two
  `http://` links that point at localhost.

After switching on Node.js coding assistance the count went from 60 to 40, because `process`, `Buffer` and the
`node:` imports now resolve. The inspection's verdict is only useful once the IDE knows what the project is.

## Story 2: the debugger answered a question the tests could not

The reaction drill adds a small correction to every press: the time between the last simulated step and the input
event, so a result is not wrong by up to a frame. The unit tests prove the arithmetic. They cannot prove that, in a
real browser, the event's timestamp and the frame loop's timestamp are on the same clock. If they were not, the
correction would sit on its 0 or 50 ms limit and quietly distort every score.

So the game was started under WebStorm's JavaScript debugger (`game in Chrome`), with a breakpoint in the
`pointerdown` handler:

1. Suspended on a real click during a run. Evaluate Expression showed an event-to-frame gap of 19.1 ms and a
   correction of 24.3 ms.
2. Smart Step Into `leadFor` to confirm the path.
3. The breakpoint was then turned into a non-suspending "Evaluate and log" breakpoint, and more clicks were made.
   Logged gaps: 13.3 to 21.4 ms. Corrections: 17.3 to 25.4 ms. None on a limit.

Result: no code change. The value of the session was a "yes" that could be shown, where before there was only an
assumption. The same session also explained a Start click that seemed to do nothing: the title had been idle for 15
seconds, the demo had just begun, and the first press only closes the demo. That is the intended behavior.

## Story 3: Air's plan mode found the bug, then built the feature

The entrant chose a daily challenge as the next feature: one seed per calendar date, so everybody at the booth plays
the same five drills that day.

**The session.** In WebStorm, Air's "New Session" started Claude Code in the project. The entrant answered its
"trust this folder?" prompt. The session was put in **plan mode** (read only) and given a written brief
([`01-daily-challenge.prompt.txt`](docs/jetbrains/air-sessions/01-daily-challenge.prompt.txt)): the five
requirements, and a request for every risk and every existing bug it met while reading.

**What came back.** A plan with exact files and signatures, the storage format change, sixteen tests, and this,
before anything else:

> at the moment a seed does **not** give the same drills to two different players. `createRun` makes one
> `mulberry32(seed)`, and all five drills draw from it in turn. FLICK draws on every hit or expiry, and SYNC draws
> on every hit. So TRACK, RADAR and SYNC depend on how the player did in the earlier drills.

The first version's README promised that `?seed=` gives "a fair head-to-head". That was false, and no test had
caught it, because every test replayed a seed with the same simulated player. The driving agent checked the claim
against `src/run.js` and `src/drills/flick.js` before accepting it. The plan listed five more bugs (B2 to B6).

**The implementation.** The entrant approved the plan in the session. A second brief
([`02-implement.prompt.txt`](docs/jetbrains/air-sessions/02-implement.prompt.txt)) asked the same session to
implement it, with rules: write the fairness test first and watch it fail, never loosen an existing test, no
commit. It did: the new test failed on the old code with `seed 42: TRACK path`, each drill got its own random
stream, and the daily challenge went in on top (switch on the title screen, its own lists, the date on the result
screen, a DAILY page on the board view). `npm test`: 102 pass. End-to-end: 37 checks pass.

**The review.** The driving agent read the source diff line by line, re-ran both test suites itself, and looked
at the new screenshots at desktop and phone size. It asked for no changes. The commit was made from WebStorm's
commit window (`637cd48`, [screenshot](docs/jetbrains/screenshots/webstorm-14-commit-daily-challenge.png)).

**One more round.** Of the remaining bugs the entrant chose B4: once 500 scores were stored, a new run below the
500th best was dropped as it was saved, so a fan at a busy booth could save a score and not appear on the board.
Third brief, same session, same rules ([`03-score-cap.report.md`](docs/jetbrains/air-sessions/03-score-cap.report.md)):
earlier days now make room first, and the run just saved always keeps its place. Commit `c153b10`.

## What did not work well

- **Air's first brief was lost.** The brief typed into Air's "New Session" box was queued behind Claude Code's
  trust prompt and never arrived. It had to be pasted again once the session was open.
- **The session opened in the user's default permission mode, not the mode picked in Air's box.** It was switched
  to plan mode by hand (Shift+Tab) before the brief was sent.
- **WebStorm reported "WebStorm has encountered a slowdown"** for most of the day on this machine (a remote
  Windows server). It stayed usable.
- **Driving an IDE through screenshots is slow and clumsy.** Clicks on popup menu items often did nothing and
  arrow keys had to be used. A person at the keyboard would have done the same IDE work several times faster.
- **Not done:** Junie. A screen-reader check of the new switch. A play test of the new build by a person (the first
  version was played by the entrant; the daily challenge and the changed FLICK spawn area have only been played by
  tests). B5 and B6 from the plan are listed and not fixed.

## How to check any of this

- `git log`: `e1542ba` is the version from before any JetBrains tool. Every commit
  after it up to `4c8cc00` came from WebStorm's commit window. Version 2, which came later, was written by an AI
  coding agent in a terminal, not in WebStorm (see the README); this file does not cover it.
- `.idea/`: written by the IDE, not by hand. `runConfigurations/` holds the three configurations named above.
- `docs/jetbrains/`: inspection summaries from WebStorm's XML export, the Air session's briefs, plan and reports
  as they were, and screenshots of the real IDE window.
- The numbers quoted here (102 tests, 37 end-to-end checks) belong to commit `4c8cc00`. To reproduce them, run
  `git checkout 4c8cc00`, then `npm test` and `npm run smoke`. Version 2 has more of both.
