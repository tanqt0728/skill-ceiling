# Skill Ceiling

**Play it:** <https://tanqt0728.github.io/skill-ceiling/> · live board for a second screen:
<https://tanqt0728.github.io/skill-ceiling/board.html> (open both in the same browser).

**The 90-second pro tryout.** A booth mini-game: five quick drills measure the five things a competitive player
trains (reaction, aim, tracking, awareness and timing), then tell you how high you climbed, what kind of player you
are and what to practice next.

- One run takes about 85 seconds. Nobody waits long, and the line keeps moving.
- No tutorial. Each drill gets one sentence, then you play it.
- Mouse, touch or keyboard. Runs in any modern browser from static files.
- Local leaderboard with a live board view for a second monitor. **No internet, no server, no accounts.**
- A daily challenge: the same five drills for everybody on the same date, with its own board.
- Original name, art, sound and text. No third-party assets and no dependencies (see [ASSETS.md](ASSETS.md)).

## The five drills

| Drill | Skill | What you do | How it scores |
|---|---|---|---|
| **SNAP** | Reaction | Press the instant the ring turns into a filled GO circle. A diamond marked FAKE sometimes appears first: ignore it. | Five trials. 160 ms or faster is full marks, 480 ms or slower is zero. A false start scores zero for that trial. |
| **FLICK** | Aim | Hit each target before it slips away. Every target appears far from the last one. | Hits in 13 seconds; a miss cancels half a hit. Targets shrink while you keep hitting. |
| **TRACK** | Tracking | Keep your pointer on a drifting orb that speeds up and shrinks. | Share of the time you stayed on it. |
| **RADAR** | Awareness | One, then two, then three dots light up. All dots then look the same and drift. When they stop, pick the lit ones. | Right picks out of six; a wrong pick cancels half a right one. |
| **SYNC** | Timing | Press while the moving marker is inside the bright arc. Each hit reverses the marker and narrows the arc. | Points for each hit, more for dead center. Pressing at random costs more than it earns. |

Each drill gives 0 to 100 points. Every point is 20 meters of altitude, so a perfect run reaches 10,000 m. The
result screen shows your **ceiling**, a rank (Ground Fog up to Stratosphere), a skill chart, a **player type** taken
from your strongest skill (The Opener, The Sharpshooter, The Anchor, The Shot-Caller, The Closer, The Flex) and a
one-line coach's note about your weakest skill.

## Daily challenge

The title screen has a **Daily challenge** switch next to START (click or tap it, or press `D`). It stays as it was
left, also after a reload. While it is on, every run uses the drills of the day: the seed comes from the local
calendar date (YYYY-MM-DD), so every player on the same date gets exactly the same five drills, however they play.

- Daily scores have their own list: "Today's daily top 5" on the title screen, the board after saving, and a DAILY
  page in the board view's rotation. They are not mixed into the normal TODAY and ALL-TIME lists.
- The result screen says DAILY CHALLENGE and shows the date.
- A run belongs to the date it started on. A daily run that ends just after midnight is stored under the day before.
- The demo and `?bot=1` runs are never daily, and an explicit `?seed=` wins over the switch.
- The drill layouts scale with the shape of the screen, so the same date looks the same on screens of the same shape
  (one booth station), but a phone in portrait places targets differently from a wide monitor.

## Controls

| Input | What it does |
|---|---|
| Mouse | Move to aim, click to act |
| Touch | Tap to act, drag to track |
| Keyboard | Arrow keys or WASD move a crosshair, Space or Enter acts |
| `D` on the title screen | Daily challenge on or off |
| `M` | Sound on or off |
| `F` | Full screen |
| `Esc` | Leave the current run |
| `Shift` + `O` on the title screen, or hold the **Staff** button for two seconds | Staff panel |

## Run it

The game is plain HTML, CSS and JavaScript modules. There is no build step.

```sh
node serve.mjs            # then open http://127.0.0.1:8080/
PORT=9000 node serve.mjs  # another port
```

Any static file server works just as well. Opening `index.html` straight from the disk does not, because browsers
do not load JavaScript modules from `file://` pages.

Useful addresses:

- `/index.html` is the game.
- `/board.html` is the live board for a second screen.
- `/index.html?seed=anything` repeats the same drill patterns every run (for a fair head-to-head). Each drill has its
  own random stream, so the drills stay the same however the earlier ones went.
- `/index.html?attract=0` turns the idle demo off.

## Booth set-up

1. Start the server on the booth PC (or host the folder on any static host and open it once while online; see
   "Offline" below).
2. Open the game in Chrome or Edge and press `F` for full screen. For a locked-down station, start the browser in
   kiosk mode, for example `chrome --kiosk http://127.0.0.1:8080/`.
3. For the second monitor, open the Staff panel and choose **Open board window**, then drag that window to the
   other screen and make it full screen. It must be the same browser on the same PC: the two windows share the
   browser's local storage, and the board updates the moment a score is saved.
4. In the Staff panel, type the booth or event name. It appears on the title screen and on the board.

What the station does by itself:

- After 15 idle seconds on the title screen it plays a demo (silent unless you allow demo sound in the Staff panel).
  Any tap or key returns to the title.
- A run that is abandoned for 25 seconds is dropped and the title returns.
- A result left alone for 40 seconds is saved with the tag shown and the title returns.
- Each new screen ignores presses for a moment, so the last press of one player cannot start the next player's run.
- The screen is kept awake where the browser supports the Screen Wake Lock API.

Staff panel: booth name, sound switches, export the scores as CSV (for prize draws; the last column, `daily`, holds
the date of daily-challenge runs) or as a JSON backup, import a backup, clear today's scores (normal and daily), clear
all scores. Tags are three letters or digits; a short list of rude tags is
replaced automatically.

## Offline

Scores are stored in the browser's `localStorage`. Nothing is ever sent anywhere, and the pages load no remote file.

When the game is served over `https`, a service worker caches every file on the first visit. After that the page
loads and plays with no network at all. On `http://127.0.0.1` the cache is off by default so that edits show up at
once; add `?sw=1` to turn it on for a test.

## Tests

```sh
npm test         # logic tests, Node's built-in test runner, no packages
npm run smoke    # end-to-end test in a headless Chrome or Edge
```

`npm test` covers the five drills, scoring, ranks, the leaderboard, CSV and backup handling, the skill chart and
the scripted player. It also covers the daily challenge (date to seed, the same drills for every player of a seed,
daily lists), the score limit, and a few repository checks (the offline cache lists every file, no remote files,
no personal data).

`npm run smoke` needs Chrome or Edge installed (set `CHROME_PATH` if it is somewhere unusual). It starts the server
and a headless browser with a throw-away profile, then plays the game through the DevTools Protocol with real
mouse, touch and keyboard events: a full run at 1920x1080, a check that the synthesized sound produces a signal,
saving a score, the live board in a second window, keyboard aiming, several runs back to back with a memory check,
the idle demo, the staff panel, layout checks at three screen sizes, a phone-sized touch run, a daily-challenge run
(the switch by key and mouse, its own lists on the title and the board), and a reload with the server stopped. It
fails on any console error, exception or failed request. Add `--shots <folder>` to save
screenshots and `--soak 20` to play more runs.

## How it was built

The first version (commit `e1542ba`) was written by an AI coding agent in a terminal. Everything after it went
through **WebStorm** and **JetBrains Air**: whole-project inspections (93 findings on the first run; 46 on the final code, each looked at
and left on purpose), Rename refactorings, a debugger session on the running game, run configurations stored in `.idea/`, and a Claude Code
session started from Air inside WebStorm that planned the daily challenge, found that a seed did not give two
players the same drills, fixed it and built the feature. Every commit after the first was made from WebStorm's
commit window.

- [`AI_SHOWCASE.md`](AI_SHOWCASE.md): the story, with who did what and what did not work.
- [`docs/jetbrains/`](docs/jetbrains/): the log, inspection summaries, the Air session's briefs, plan and reports,
  and screenshots of the IDE.

## How the code is organized

```
index.html, board.html, styles.css   pages and styles
src/drills/*.js                      the five drills: pure state machines (create, step, input, score)
src/run.js                           the sequence of a run: intro card, drill, score card, repeat
src/daily.js                         daily challenge: date to seed, which seed a run uses
src/scoring.js                       ceiling, ranks, player types, coach's notes
src/leaderboard.js                   score list, tags, day filter, CSV, backup, storage adapter
src/bot.js                           scripted player for the idle demo and the tests
src/radar.js, src/markup.js          pure builders for the skill chart and score rows
src/render/*.js                      canvas drawing: sky, drills, effects
src/audio.js                         synthesized sound and music (Web Audio)
src/main.js, src/board.js            browser glue: loop, input, screens, storage events
sw.js, manifest.webmanifest          offline cache and install metadata
serve.mjs                            static server for local use
test/, tools/smoke.mjs               tests
```

The rules of the game never touch the browser. Time only advances through `step(state, dt)`, randomness comes from
a seeded generator, and input arrives as plain `{ type, x, y }` objects in arena units, where the short side of
the play area is always 1. That is why the same code plays the same on a phone and on a 1080p screen, why a run
can be replayed exactly from its seed, and why the tests can play thousands of simulated seconds in under a second.

All tuning numbers sit in a frozen config object at the top of each drill file.

## Known limits

- The live board works between windows of one browser on one PC. Two PCs do not share a board.
- Scores live in that browser's storage. Clearing site data clears the board; use **Export backup** first.
- The browser keeps at most 500 scores. When that is full, the lowest scores from earlier days make room first:
  today's runs and today's daily runs stay, and a run just saved always gets its place. An import says how many
  scores did not fit; export a backup first if the old ones matter.
- After an update, reload every open window (game and board). A window still running an older version does not know
  the daily-challenge date, and if it saves a score it stores every daily run as a normal one.
- The difficulty numbers were set by reasoning and by simulated players, not by a play test with real people.
  Expect to adjust them after the first real session.
- Keyboard aiming works in every drill, but FLICK and TRACK are easier with a mouse or a finger.
- Reaction times include the display's and the input device's own delay, so compare scores made on the same station.

## How this was built

This first version was written by an AI coding agent (Claude, through Claude Code) from a written brief by David
Tan, who set the goal, the constraints and the review points. The agent designed the game, wrote the code, the
tests and this document, and checked the result with the test suites described above.

## License

[MIT](LICENSE). Copyright (c) 2026 David Tan.
