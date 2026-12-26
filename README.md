# Skill Ceiling

**Play it:** <https://tanqt0728.github.io/skill-ceiling/> · live board for a second screen:
<https://tanqt0728.github.io/skill-ceiling/board.html> (open both in the same browser).

**Beat the player before you. Five drills, ninety seconds, one sky.** A booth mini-game: five quick drills measure
reaction, aim, tracking, awareness and timing. Every point is altitude, and while you climb you race the recorded
climb of whoever holds the line. Win, and the next player in the queue has to beat you.

- One run takes about 90 seconds, cards included. No tutorial: each drill gets one sentence and a 3-2-1.
- The winner stays on. The next player gets the same five drills, so the race is fair.
- A second screen shows the race live for the people who wait.
- Every player can take a card home: a QR code on the screen, no upload, no account.
- Mouse, touch or keyboard. Runs in any modern browser from static files. **No internet, no server, no accounts.**
- A daily challenge: the same five drills for everybody on the same date, with its own board.
- Original name, art, sound and text. No third-party assets and no dependencies (see [ASSETS.md](ASSETS.md)).

## The five drills

| Drill | Skill | What you do | How it scores |
|---|---|---|---|
| **SNAP** | Reaction | Press the instant the lamp shows GO. A diamond sometimes lights up first: that is a fake, ignore it. | Five trials. 160 ms or faster is full marks, 480 ms or slower is zero. A false start scores zero for that trial. |
| **FLICK** | Aim | Hit each drone before it slips away. Every drone appears far from the last one. | Hits in 13 seconds; a miss cancels half a hit. Drones shrink while you keep hitting. |
| **TRACK** | Tracking | Keep your pointer on a comet that speeds up and shrinks. | Share of the time you stayed on it. |
| **RADAR** | Awareness | Two planes light up, then three, then three again. All planes then look the same and fly on, faster each round. When they stop, pick the ones that were lit. | Right picks out of eight, and a small part for speed. A wrong pick cancels half a right one. |
| **SYNC** | Timing | Press while the needle is inside the bright gate. Each hit reverses the needle and narrows the gate. | Points for each hit, more for dead center. Pressing at random costs more than it earns. |

Each drill gives 0 to 100 points. Every point is 20 meters of altitude, so a perfect run reaches 10,000 m. You climb
while you play: every hit moves you up, and each rank line on the way (Low Stratus at 2,000 m up to Stratosphere at
9,000 m) is a ceiling that breaks when you pass it.

The result opens with the race: who won, and both climbs side by side with their heights. Then come your rank, the
five skills side by side, a skill chart with the other climb on top, a one-line coach's note and your **player type**. There are 17 types:
one for each skill, one for each pair of skills that stand out together (The Quickdraw, The Laser Pointer, The
Forecaster and so on), The Flex for an even chart and The Rookie.

## The line: winner stays on

- The first run of a line races **HOUSE BOT**, a scripted climb that is always labeled as a bot. It plays the same five
  drills as you, computed from the same seed.
- Beat it, save a three-character tag, and you hold the line. The title screen now tells everybody to beat you.
- The next player gets **the same five drills** and races your recorded climb, moment by moment. Higher ceiling wins;
  a tie goes to the champion.
- Three wins in a row, and the champion **retires undefeated**. A new line opens with new drills. A line also ends after
  ten runs, and every line ends with the day. A run that started before midnight does not count for the new day's line.
- Leaving a race against a champion in the last drill counts as a loss, so nobody can take a win away from the champion
  by quitting. Leaving earlier changes nothing.
- HOUSE BOT climbs very differently from one set of drills to the next. A new line starts on drills where it reaches
  between about 4,800 m and 5,600 m.
- After saving, **NEXT CHALLENGER** starts the next run at once. **REMATCH** (key `R`) lets the loser of the race go
  again and is the only case where the game keeps a tag.
- A player who leaves without a tag is kept as a guest: the run counts for the staff totals, but a guest is on no board
  and never holds the line.

## Take-home card

After saving, a QR code opens the player's card on their own phone: tag, player type, ceiling, the five skills and who they
raced, with both climbs as the picture. The phone draws the card from the part of the link after `#`, which browsers do not send to any server. From
there a player can save the card as a picture or send **BEAT MY CLIMB**, a link that lets a friend race these
five scores. (The seconds between two scores of a card are filled in evenly, because the link holds the five scores and
not the whole climb. The link also holds the drill seed, but the layout follows the shape of the screen: on an upright
phone the targets of a wide booth screen stand in other places, and RADAR planes can fly another way.)

The QR code points to `card.html` next to the game when the game runs on an `https` address, and to
<https://tanqt0728.github.io/skill-ceiling/card.html> when it runs from `localhost`, because a phone cannot reach a
booth PC's `localhost`. Staff can set another address in the Staff panel. The booth itself needs no internet for any
of this; the visitor's phone does, to open the page.

The saved screen also shows a four-character **claim code**. The CSV export has the same code, so staff can check that a
prize goes to the person who played. Two runs can share a code by chance, so compare the tag too.

## Daily challenge

The title screen has a **Daily challenge** switch next to START (click or tap it, or press `D`). It stays as it was
left, also after a reload. While it is on, every run uses the drills of the day: the seed comes from the local
calendar date (YYYY-MM-DD), so every player on the same date gets exactly the same five drills, however they play.

- The race is against the best daily climb so far, or HOUSE BOT if there is none. Daily runs never change the line.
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
| Any press during the idle demo | Starts a run at once |
| Any press while the result comes in | Shows the whole result |
| `R` on the saved screen | Rematch (Space or Enter calls the next challenger) |
| Hold the **X** in the top left corner, or press `Esc` | Leave the current run |
| `D` on the title screen | Daily challenge on or off |
| `M` | Sound on or off |
| `F` | Full screen |
| Hold the **Staff** button for two seconds, or `Shift` + `O` on the title screen without the booth lock | Staff panel |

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
- `/index.html?seed=k3xq2ab&vs=KAI-81.74.90.62.77` is a challenge: these drills, against these five scores. The card
  page makes such links. Runs with a `?seed=` never change the line.
- `/index.html?booth=1` locks the station (see below).
- `/index.html?motion=1` shows all motion even if the system asks for less. Without it the game follows the system's
  "reduce motion" setting.
- `/index.html?attract=0` turns the idle demo off.

## Booth set-up

1. Start the server on the booth PC (or host the folder on any static host and open it once while online; see
   "Offline" below).
2. Open the game in Chrome or Edge and press `F` for full screen. For a locked-down station, start the browser in
   kiosk mode, for example `chrome --kiosk http://127.0.0.1:8080/`.
3. For the second monitor, open the Staff panel and choose **Open board window**, then drag that window to the
   other screen and make it full screen. It must be the same browser on the same PC: the two windows share the
   browser's local storage, and the board updates the moment a score is saved.
   While somebody plays, it shows the race live: both climbers, the gap in very large type, streaks, broken ceilings
   and then who won, until the winner has entered a tag. Between runs, it shows who to beat and the scores.
4. In the Staff panel, type the booth or event name. It appears on the title screen, the board and the cards.
5. Turn on **Booth lock** in the Staff panel, or open `/index.html?booth=1`. It hides the sound, full screen and daily
   switches from visitors and turns the keys `M`, `F`, `D` and `Shift` + `O` off. The Staff panel still opens with a
   two-second hold.

What the station does by itself:

- After 15 idle seconds on the title screen it plays a demo (silent unless you allow demo sound in the Staff panel).
  Any press starts a run, except the function keys; `Esc` goes to the title.
- After six seconds without input inside a drill (eight in SNAP), the drill pauses and the game asks STILL THERE? In
  RADAR only the time to answer counts, not the time to watch. Any move or press goes on. After ten more seconds the run is dropped and the title returns.
- A result left alone for 40 seconds is saved as a guest and the title returns.
- Each new screen ignores presses for a moment, so the last press of one player cannot start the next player's run.
- The screen is kept awake where the browser supports the Screen Wake Lock API.

Staff panel: booth name, sound switches, daily challenge, booth lock, address of the card page, export the scores as CSV
(for prize draws; the last columns hold the date of daily runs, whether the player left as a guest, and the claim code)
or as a JSON backup, import a backup, start a new line, clear today's scores (normal and daily), clear all scores. Tags
are three letters or digits; a short list of rude tags is replaced automatically.

## Offline

Scores are stored in the browser's `localStorage`. Nothing is ever sent anywhere, and the pages load no remote file.

When the game is served over `https`, a service worker caches every file on the first visit. After that the page
loads and plays with no network at all. On `http://127.0.0.1` the cache is off by default so that edits show up at
once; add `?sw=1` to turn it on for a test.

## Tests

```sh
npm test         # logic tests, Node's built-in test runner, no packages
npm run smoke    # end-to-end test in a headless Chrome or Edge, about eight minutes
npm run sound    # renders every sound and song in a headless Chrome and measures it
```

`npm test` covers:

- the five drills, scoring, ranks, player types, the recorded climbs, HOUSE BOT, the line and its rules;
- the live messages, and that the game and the board show the same race at the same moment;
- the card links and the QR encoder, whose codes are read back by a separate decoder in the test;
- the leaderboard, CSV and backup handling, the daily challenge, and the words of every result;
- the notes of all songs and effects;
- the repository itself: the offline cache lists every file, no remote files, no personal data.

`npm run smoke` needs Chrome or Edge installed (set `CHROME_PATH` if it is somewhere unusual). It starts the server
and a headless browser with a throw-away profile, then plays the game through the DevTools Protocol with real mouse,
touch and keyboard events. It has eight parts, and `--only line,phone` runs just some of them:

| Part | What it does |
|---|---|
| `play` | A whole run in real time with the mouse: live altitude, broken ceilings, 3-2-1, the reveal and its skip, saving, the QR link, the next challenger |
| `line` | A takeover, three defenses to retirement, a near miss, a rematch and a walk-off, with the live board in a second window |
| `booth` | The idle demo, STILL THERE?, hold to quit, the Staff panel, the booth lock, a small laptop screen |
| `link` | A challenge link with reduced motion, the card page, and BEAT MY CLIMB back into a race |
| `phone` | A phone-sized touch screen from START to REMATCH |
| `daily` | The daily switch, and a whole run in real time with the keyboard alone |
| `soak` | Several runs back to back with a memory check |
| `offline` | The game, the board and the card page with the server stopped |

Each part fails on any console error, exception or failed request. Add `--shots <folder>` to save screenshots and
`--soak 20` to play more runs.

## How it was built

The first version (commit `e1542ba`) was written by an AI coding agent in a terminal. The work after it, up to
commit `4c8cc00`, went through **WebStorm** and **JetBrains Air**: whole-project inspections (93 findings on the first run;
46 on the last inspected code, each looked at and left on purpose), Rename refactorings, a debugger session on the running game, run configurations stored in `.idea/`, and a Claude Code
session started from Air inside WebStorm that planned the daily challenge, found that a seed did not give two
players the same drills, fixed it and built the feature. After the first commit, every commit up to `4c8cc00` was made
from WebStorm's commit window.

Version 2 was first written outside JetBrains tools: the line, the live race and climb, HOUSE BOT, the live board, the
take-home card, the new art and sound, and the harder drills came from an AI coding agent (Claude, through Claude Code)
in a terminal. That state is commit `1fbbcba`. Then it went through **WebStorm** too. An inspection of the whole project
gave 374 findings, most of them false alarms. A logging breakpoint in the debugger showed that the game and the second
screen could disagree about the gap, and even about who leads; commit `8c3ce9b` fixes that and has a test for it. Both
commits and the ones after them were made from WebStorm's commit window.

- [`AI_SHOWCASE.md`](AI_SHOWCASE.md): the story, with who did what and what did not work.
- [`docs/jetbrains/`](docs/jetbrains/): the log, inspection summaries, the Air session's briefs, plan and reports,
  and screenshots of the IDE.

## How the code is organized

```
index.html, styles.css               the game page
board.html, board.css                the second screen (also loads styles.css)
card.html, card.css                  the take-home card
src/drills/*.js                      the five drills: pure state machines (create, step, input, running score)
src/run.js                           the sequence of a run: intro card, drill, score card, repeat; the live altitude
src/rival.js                         recorded climbs, HOUSE BOT, who won
src/line.js                          winner stays on: champion, defenses, retirement
src/daily.js                         daily challenge: date to seed, which seed a run uses
src/scoring.js                       ceiling, ranks, player types, coach's notes
src/words.js                         what the game says about a race
src/leaderboard.js                   score list, tags, claim codes, CSV, backup, storage adapter
src/live.js                          the messages from the game to the board
src/cardlink.js, src/qr.js           card links and the QR encoder
src/bot.js                           scripted player: HOUSE BOT, the idle demo and the tests
src/radar.js, src/markup.js          pure builders for the skill chart and score rows
src/render/*.js                      canvas drawing: sky, race tower, drills, effects, title
src/audio.js                         synthesized sound and music (Web Audio)
src/ui/*.js                          tag entry, Staff panel, small page helpers
src/main.js, src/board.js, src/board/*.js, src/card.js   browser glue of the three pages
sw.js, manifest.webmanifest          offline cache and install metadata
serve.mjs                            static server for local use
test/, tools/smoke.mjs               tests
```

The rules of the game never touch the browser. Time only advances through `step(state, dt)`, randomness comes from
a seeded generator, and input arrives as plain `{ type, x, y }` objects in arena units, where the short side of
the play area is always 1. So the same code plays the same on a phone and on a 1080p screen, and a run can be
replayed exactly from its seed and its input. The tests play thousands of simulated seconds in under a second.

All tuning numbers sit in a frozen config object at the top of each drill file.

## Known limits

- The live board works between windows of one browser on one PC. Two PCs share neither a board nor a line.
- Scores live in that browser's storage. Clearing site data clears the board; use **Export backup** first.
- A seed gives the same drills on screens of the same shape. A phone in portrait and a wide monitor get different layouts
  from the same seed, so a card raced on a phone is a race against five scores, not against the same targets.
- `?bot=1` lets a scripted player play the game for tests. Its runs are marked BOT and are on no board.
  With `&line=1` they count like a person's runs, for the tests and for filming; a video made that way should say so.
- The browser keeps at most 500 scores. When that is full, the lowest scores from earlier days make room first:
  today's runs and today's daily runs stay, and a run just saved always gets its place. An import says how many
  scores did not fit; export a backup first if the old ones matter.
- After an update, reload every open window (game and board) twice: the first load still shows the cached files. A window still running an older version does not know
  the daily-challenge date, and if it saves a score it stores every daily run as a normal one.
- The difficulty numbers, HOUSE BOT's level and the player types were set by reasoning and by simulated players, not by
  a play test with real people. Expect to adjust them after the first real session.
- The sound was checked by measurement (levels, clipping, notes in key), not by a listening test.
- The QR codes were checked with a decoder written for the tests. Scan one with a real phone before an event.
- Keyboard aiming works in every drill, but FLICK and TRACK are easier with a mouse or a finger.
- Reaction times include the display's and the input device's own delay, so compare scores made on the same station.

## Who wrote it

The first version was written by an AI coding agent (Claude, through Claude Code) from a written brief by David
Tan, who set the goal, the constraints and the review points. The agent designed the game, wrote the code, the
tests and this document, and checked the result with the test suites described above.

## License

[MIT](LICENSE). Copyright (c) 2026 David Tan.
