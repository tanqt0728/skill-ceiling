# Daily Challenge mode for Skill Ceiling — implementation plan

## Context

The goal is a "Daily challenge" switch on the start screen. When it is on, the run's seed comes from the local
calendar date, so every player gets the same five drills that day. Daily scores get their own "Today" list on the
title screen, the result screen and board.html. The rules stay the same as now: plain ES modules, JSDoc, small pure
functions, constants at the top, no network and no dependencies.

**A problem found while reading:** at the moment a seed does **not** give the same drills to two different players.
`createRun` makes one `mulberry32(seed)` (src/run.js:23), and all five drills draw from it in turn
(src/run.js:39). FLICK draws on every hit or expiry (`spawn`, src/drills/flick.js:26-28), and SYNC draws on every
hit (src/drills/timing.js:62). So TRACK, RADAR and SYNC depend on how the player did in the earlier drills. I checked
this with the real modules: seed 42, played by bots of skill 0.1 and 0.95, gives `react same, flick same, track
DIFFERENT, aware DIFFERENT, timing DIFFERENT`. The daily challenge needs this fixed (step 1). The same fix also makes
the README's `?seed=` "fair head-to-head" claim true.

## Decisions (please confirm or change when you review)

- **Daily scores are a separate list.** They are left out of the normal TODAY and ALL-TIME lists. A daily entry
  shows only in the daily list for the date it carries. That keeps "normal runs work as before".
- **The run's date is fixed when the run starts.** The seed and the stored `daily` date both come from
  `dayKey(Date.now())` at `startRun`, not at save time.
- **The switch is a station setting** in the existing settings key (`skill-ceiling.settings.v1`). Other tabs pick
  it up through the existing `storage` / BroadcastChannel refresh.
- **The scores key stays `skill-ceiling.scores.v1`.** The format change only adds an optional field, so old data
  loads unchanged and no migration is needed.

## Changes, file by file

### 1. `src/run.js`: one random stream per drill (fixes the bug above)

```js
/** Seed of drill `index` in a run: depends only on the run seed, never on how earlier drills went. */
export function drillSeed(seed, index) { return (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0; }
```
- In `stepRun`, change `def.mod.create(run.rng, run.arena)` to `def.mod.create(mulberry32(drillSeed(run.seed, run.index)), run.arena)`.
- Delete `rng` from `createRun`'s state. Nothing else reads `run.rng`; I checked with grep.
- Optional but needed for "exactly the same": in `src/drills/flick.js` `spawn`, use
  `const pad = cfg.margin + cfg.r0` in place of `cfg.margin + r`. Today the spawn area depends on the current
  target size, which shrinks with the player's hits. With a fixed pad, target k is at the same spot for every
  player on the same arena shape. Targets end up slightly further from the edges when they are small. That is a
  small tuning change: run the simulated-player tests again.
- Side effect: every existing `?seed=` now gives different drills than before. Nothing stored depends on that, but
  say it in the commit message.

### 2. New `src/daily.js` (pure, imports only `./rng.js`)

```js
export const DAILY_SALT = 'skill-ceiling/daily/'; // never change: it would change every past and future daily
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written as YYYY-MM-DD ("2026-02-30" is false). */
export function isDayKey(text) { /* regex + round trip through Date.UTC */ }

/** The run seed for a date. Throws a RangeError on anything that is not a day key. */
export function dailySeed(day) { return seedFromString(DAILY_SALT + day); }

/**
 * Chooses a run's seed. Order of precedence: demo, then an explicit ?seed=, then a bot run, then daily, then random.
 * @param {{demo: boolean, urlSeed: (string|null), bot: boolean, daily: boolean, day: string, random: number}} o
 * @returns {{seed: number, daily: (string|null)}}  daily is the day key when this is a daily run
 */
export function chooseSeed({ demo, urlSeed, bot, daily, day, random }) { … }
```
- `random` is passed in (main.js gives `(Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0`, the same as
  today), so the function stays pure.
- Demo: random, not daily. `urlSeed` (non-empty, not a demo): `seedFromString(urlSeed)`, not daily. This matches
  today, where `?seed=` also applies to bot runs. Bot (`?bot=1`, no seed): random, not daily. Otherwise:
  `dailySeed(day)` if `daily`, else random.
- The file must not contain the words `document`, `window`, `localStorage` or `navigator`, **not even in
  strings**. The "game logic stays free of browser APIs" test (test/view.test.mjs:159) checks every `src/*.js`
  automatically, and it removes only comments before checking.
- Pinned values, computed from today's `seedFromString` (use these as the regression test):
  `dailySeed('2026-12-09') === 1831121849`, `dailySeed('2026-12-10') === 4196913223`.

### 3. `src/leaderboard.js`: storage format and lists

**Entry format:** add an optional `daily: 'YYYY-MM-DD'`. In `normalizeEntry`, keep it only if
`isDayKey(e.daily)`, and add the key **only when it is valid**
(`...(isDayKey(e.daily) ? { daily: e.daily } : {})`). Old entries then normalize to exactly the same object as
today, so the existing round-trip tests still pass, and a garbage `daily` turns the entry back into a normal one
instead of dropping it.

New and changed functions:
```js
/** Normal (not daily) entries of the local day of `now`. Daily entries are left out. */
export function entriesForDay(entries, now, offsetMinutes = …)   // add `!e.daily` to the filter
/** Daily-challenge entries for one date, best first. */
export function dailyForDay(entries, day)                          // e.daily === day
/** Every normal entry, best first (for ALL-TIME). */
export function normalEntries(entries)
/** Removes the day's normal entries (by ts) and the day's daily entries (by date). */
export function removeDay(entries, now, offsetMinutes = …)         // dayKey(ts) !== key && e.daily !== key
```
- `toCSV`: add a `daily` column at the **end** (empty for normal runs), so the columns that already exist keep
  their positions for whoever reads the CSV.
- `DEFAULT_SETTINGS` / `loadSettings` / `saveSettings`: add `daily: data.daily === true` (off by default, off on
  corrupt or blocked storage).
- The JSON backup can keep `version: 1`, because the added field is optional and the old `parseImport` ignores
  unknown fields.

### 4. `src/markup.js`

- `placeText(pos, total, where = 'today')` returns `` `${pos}${suffix} of ${total} ${where}` ``. Daily runs pass
  `"in today's daily"`. The existing tests do not change.

### 5. `index.html` + `styles.css`

- On the title screen, put a row with START and the switch side by side, so the hero gets no taller. The smoke test
  checks the title for vertical overflow at 1366x768 (tools/smoke.mjs:464). In portrait the row stacks (the
  portrait screen already scrolls, and only its width is checked):
  ```html
  <div class="start-row">
    <button id="btn-start" …>START</button>
    <button id="btn-daily" class="daily-toggle" type="button" role="switch" aria-checked="false">
      <span class="switch" aria-hidden="true"></span>
      <span class="daily-text"><b>Daily challenge</b><small id="daily-date">Same drills for everyone today</small></span>
    </button>
  </div>
  ```
- Give the board heading an id: `<h2 id="title-board-title">TODAY'S TOP 5</h2>`.
- Change the controls hint to "Space or Enter to start · D for daily challenge".
- Result screen: add `<p id="result-daily" class="daily-badge hidden"></p>` above the `YOUR CEILING` eyebrow,
  with text like `DAILY CHALLENGE · 2026-12-09`.
- CSS: reuse the existing tokens only. The switch is a pill with `var(--faint)` when off and `var(--mint)` when on.
  Reuse `.btn` and `.btn-ghost` for the button's focus ring, hover and `touch-action: manipulation`. `.daily-badge`
  has mint text and the same letter-spacing as `.card-step`. Add `.start-row { display:flex; align-items:center;
  gap }`. Under `max-aspect-ratio: 1/1`, use `flex-direction: column`.

### 6. `src/main.js`

- **State:** add `game.daily = null` (the run's day key or null). Copy it into `game.result.daily` in `showResult`.
  Add `daily: game.daily` to `snapshot()` for the smoke test.
- **Seed choice** in `startRun` (replaces line 206):
  ```js
  const choice = chooseSeed({ demo, urlSeed: opts.seed, bot: opts.bot, daily: settings.daily,
    day: dayKey(Date.now()), random: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0 });
  game.daily = choice.daily;
  game.run = createRun(choice.seed, game.arena);
  ```
  The bot RNG keeps using `choice.seed ^ 0x51ed`.
- **Switch:**
  ```js
  /** Flips the daily-challenge setting and tells other tabs. */
  function toggleDaily() {
    settings = { ...settings, daily: !settings.daily };
    saveSettings(store, settings);
    if (channel) channel.postMessage({ type: 'settings' });
    renderTitleBoard();
    sfx('ui');
  }
  ```
  `renderTitleBoard` sets `aria-checked`, a `.on` class and `#daily-date` (when on, today's key, for example
  "2026-12-09 · same drills for everyone"). It also chooses which list the title board shows: when on,
  `dailyForDay(entries, dayKey(Date.now()))` under the heading "TODAY'S DAILY TOP 5"; when off, the existing
  `today()`. Keep the empty-list text in step with that.
- **Mouse, touch and keyboard:**
  - Click handler: `byId('btn-daily').addEventListener('click', (e) => { noteInput(); if (game.mode === 'title')
    toggleDaily(); if (e.detail) e.currentTarget.blur(); })`. `e.detail > 0` means a mouse or touch click. Removing
    focus after one keeps the next Space or Enter press starting the run, as it does now. A keyboard-made click
    (`detail === 0`) keeps focus, so the user can press it again.
  - In the `keydown` handler, title branch: `key === 'd'` → `toggleDaily()`. In run mode `d` is a movement key, but
    that branch comes later, so there is no clash. On the result screen letters go to the tag entry first, so there
    is no clash there either.
  - In the title branch, **before** the `isAction` check: when `e.target` is a `<button>` inside `#screen-title`,
    return and let the browser click it. Today Space or Enter on a Tab-focused button starts a run, which is
    existing bug B3 below. This change fixes it, and the new switch needs it.
- **Saving:** `saveScore` adds `...(res.daily ? { daily: res.daily } : {})` to the entry. After saving, the list is
  `res.daily ? dailyForDay(entries, res.daily) : today()`. The `#saved-title` heading becomes
  `DAILY · ${res.daily}` or "TODAY'S BOARD". The place text is `placeText(rank, total, res.daily ? "in today's
  daily" : 'today')`.
- **Staff panel:** `saveOps` builds `settings` from scratch from three fields (main.js:646). That would reset `daily`
  every time the staff edit the panel. Change it to `{ ...settings, booth: …, sound: …, attractSound: … }`. The
  status line can add "N daily today".
- **Midnight on an idle title screen:** with `?attract=0` the title is never re-rendered, so the date next to the
  switch and the daily list would stay on yesterday. In `update`, once a second while on the title, compare
  `dayKey(Date.now())` with the last rendered day and call `renderTitleBoard()` when it changes. (With the demo on,
  `showTitle` already re-renders every 15 s.)

### 7. `src/board.js`

- Replace `showAll` (boolean) with `view` (`'today' | 'daily' | 'all'`). Rotate every 12 s through the views that
  have rows: TODAY always, DAILY only if `dailyForDay(entries, todayKey)` is not empty, ALL-TIME only if there are
  older normal entries. That is the same rule as the current `hasOlder`. Keep it as a small helper,
  `nextView(view, available)`.
- The lists: `today = entriesForDay(…)` (normal only now), `daily = dailyForDay(entries, dayKey(now))` and
  `all = normalEntries(entries)`.
- Header: `#board-mode` becomes `DAILY` and `#board-count` becomes `` `${day} · ${n} runs` ``. "Latest climb"
  takes the newest entry from today's normal runs together with today's daily runs.
- The smoke test only saves normal runs, so the DAILY view never shows up there and `rows()` counts stay the same.

### 8. `sw.js` and the README

- Add `'src/daily.js'` to `PRECACHE`. The offline-cache test fails without it. Bump `CACHE` to
  `'skill-ceiling-v2'`. Without the bump, cache-first serving keeps the old files for ever.
- README: add a "Daily challenge" section, the `D` key in the controls table, the new CSV column, a note that
  `?seed=` now really repeats all five drills, and a note under Known limits: "after an update, reload every open
  window".

## New and changed node:test tests

New file **`test/daily.test.mjs`**:
1. `isDayKey` accepts `2026-12-09` and `2028-02-29`, and rejects `2026-02-30`, `2026-13-01`, `26-12-09`,
   `2026-1-9`, `''`, `null`, `20261209` and `' 2026-12-09'`.
2. `dailySeed` is pinned: `'2026-12-09'` → `1831121849` and `'2026-12-10'` → `4196913223`. Different days give
   different seeds, and it throws on a bad key.
3. `dailySeed(day) !== seedFromString(day)`: a plain `?seed=2026-12-09` does not pass itself off as the daily.
4. `chooseSeed` precedence table: demo beats everything, `urlSeed` beats daily, a bot run without a seed is not
   daily, an empty `urlSeed` counts as none, daily on gives `{seed: dailySeed(day), daily: day}`, and daily off
   gives `{seed: random, daily: null}`.
5. Same date, same drills: build the drill state of all five drills from `createRun(dailySeed(d), ARENA)` twice and
   compare them.

In **`test/core.test.mjs`**:
6. Fairness: one seed, bots of skill 0.1 and 0.95. The TRACK `path`, the RADAR dot layout and the SYNC first
   `theta`/`phi` are equal, and so is the FLICK target sequence of the first N spawns if the flick pad change is
   made. **This fails on the current code and passes after step 1.**
7. `drillSeed` gives five different seeds per run and never depends on anything but `(seed, index)`.

In **`test/leaderboard.test.mjs`**:
8. Old entries without `daily` normalize to exactly the same object as before (`deepEqual`), with no `daily` key.
9. A valid `daily` is kept. A garbage `daily` (`'yesterday'`, `42`, `'2026-02-30'`) is dropped and the entry stays as
   a normal one.
10. `entriesForDay` leaves daily entries out. `dailyForDay` returns only entries for that date, sorted. A daily entry
    saved just after midnight (`ts` on day 2, `daily` = day 1) appears in day 1's daily list and in neither day's
    normal list.
11. `removeDay` removes that day's normal entries and that day's daily entries, and keeps other days.
12. `normalEntries` leaves daily entries out.
13. CSV: the header ends with `,daily`, and a daily row ends with its date while a normal row ends with an empty
    cell. Update the existing header assertion (line 129).
14. Storage round trip with a mixed list of normal and daily entries, plus v1 data written before this change
    (a raw JSON string fixture) loading unchanged.
15. Settings: `daily` defaults to false, survives a round trip, and is false on broken storage. Update the
    `deepEqual`s on lines 169, 183 and 186 to include `daily: false`.

In **`test/view.test.mjs`**:
16. `placeText(2, 9, "in today's daily")` returns `"2nd of 9 in today's daily"`, and the default still says
    `today`.

Optional smoke step (tools/smoke.mjs): on the title press `D`, then check that `aria-checked="true"` survives a
reload. Play a bot run and check that `snap().daily` is today's key, that the saved entry has `daily`, and that the
board reaches the DAILY view. Run the 1366x768 title overflow check with the switch on.

## Risks and edge cases

- **Midnight during a run:** the date is fixed when the run starts, so the seed and the stored `daily` always
  match. The entry's `ts` is after midnight, but its `daily` is yesterday. It will not show under the new day's
  daily list, and it is in neither day's normal list. The result screen still shows yesterday's date and
  yesterday's daily list, which is consistent. "Play again" after midnight picks the new day.
- **Time zones:** the seed comes from the *local* date string, so two players with the same date get the same
  drills even in different zones. At the same moment, players either side of the date line play different
  dailies. That is the intended "local calendar date". A booth PC with a wrong clock or wrong zone plays the wrong
  day. On DST days `dayKey` uses the offset of each timestamp, and `entriesForDay` uses the offset at `now` for
  every entry. That is already the case today and only shifts entries within an hour of midnight (B6).
- **Same drills ≠ same screen:** drill layouts scale with `game.arena`, which follows the window's aspect ratio
  (`makeArena`). A phone in portrait and a 16:9 monitor get the same random draws but different positions. One
  booth screen is fine. Say so in the README.
- **Two tabs:** turning the switch on in one tab flips the other tab's title through the `storage` event. A run
  already going in the other tab keeps the date it started with. Saves re-read before writing (main.js:255), as now.
  The window between that read and the write is small but not zero, and that is an existing limit.
- **An older version still running in a tab** (not reloaded after an update, or served from the old SW cache): its
  `normalizeEntry` strips `daily`, and when it saves it **rewrites the whole list**, so every stored daily entry
  becomes a normal one. That loses the label, not the score. Ways to reduce it: bump the SW cache, add the README
  note, and reload the board and game windows after an update. A new scores key (v2) would avoid this, but old
  tabs would then write scores the new code never reads, which is worse.
- **An older board.html reading new storage:** it filters by `ts` and ignores `daily`, so daily runs show up mixed
  into its TODAY list. That is harmless and goes away on reload.
- **The new board reading old storage:** entries without `daily` are normal runs, so nothing changes.
- **The 500-entry cap** (B4) now covers daily and normal entries together.
- **Staff `saveOps`** would reset `daily` (handled in step 6).
- **Focus after a click:** without the `e.detail` blur, a mouse user who clicks the switch and then presses Space
  would flip it again instead of starting.
- **Pure-module test:** do not write browser API names in `daily.js`, not even in strings.
- **Seed stability:** `DAILY_SALT`, `seedFromString`, `drillSeed` and the order of each drill's draws now decide
  what everyone plays on a date. Test 2 pins the first two. A later tuning change to a drill changes the daily
  without warning. That is acceptable, but put the reason in the commit message.
- **Existing seed-based tests** (`run: a session fits a booth`, `a sharper player climbs higher`, `strong average >
  8000`) run on different drill patterns after step 1. They are statistical and will probably still pass, but run
  them before you rely on that.

## Existing bugs found (separate from this feature)

- **B1, seeds do not repeat drills 3–5.** See Context. The README promise about `?seed=` is wrong today. Fixed by
  step 1.
- **B2, FLICK spawn area depends on the player's hits** (`pad = margin + r`, flick.js:23). Even with B1 fixed,
  target positions drift between players. Optional fix in step 1.
- **B3, keyboard users cannot use the title buttons.** The global `keydown` handler takes Space and Enter on the
  title and starts a run (main.js:509-511), even when a button (Sound, Full screen, Staff) has keyboard focus.
  Fixed by the button check in step 6.
- **B4, the score cap drops new low scores without a word.** `addEntry` keeps the 500 best scores of all time
  (leaderboard.js:54). On a long event, a new run below the 500th best is discarded as it is saved. Then
  `rankOf` returns 0, `#saved-place` stays empty, and today's board fills only with runs that beat the all-time
  cut-off. `parseImport` has the same cap, so a backup with more than 500 rows is cut short. Suggested fix: when
  over the cap, drop the lowest entries from *earlier days* first, and never today's or today's daily entries.
- **B5, a sound change from another tab is not applied.** `refreshFromStorage` reloads `settings` but never calls
  `audio.setEnabled(settings.sound)` (main.js:685-689). The button label updates and the sound does not.
- **B6, DST edge:** `entriesForDay` and `removeDay` use the offset at `now` for every entry. On the morning after a
  DST change, an entry from just before midnight can be counted on the wrong day.

## Verification

1. `npm test`: all old tests pass after the updates listed above, and the new ones pass. Test 6 fails on the
   current code, which confirms B1.
2. `node serve.mjs`, open `/index.html?attract=0`:
   - Turn the switch on by click, by tap (devtools touch mode), by Tab+Space and by `D`. Each time the switch
     changes and nothing starts. Reload: it is still on.
   - Press START, then Space after a mouse click on the switch: the run starts.
   - Play two daily runs with very different play (one idle, one active), and compare `skillCeiling.snapshot()` at
     each drill's start. The orb path, the dots and the arcs are the same.
   - The result shows `DAILY CHALLENGE · <today>`. After saving, the side list is the daily list, and the title
     shows "TODAY'S DAILY TOP 5". Switch it off: the normal list comes back without the daily entry.
   - `?seed=abc` with the switch on gives `snapshot().daily === null`. `?bot=1` gives `daily === null`. The demo
     gives `daily === null`.
   - board.html in a second window rotates TODAY → DAILY → ALL-TIME and updates live when a daily score is saved.
   - Put a v1 scores array (copied from before the change) in localStorage: the title and the board load it, and it
     appears as normal runs.
3. `npm run smoke` (plus the optional daily step). The 1366x768 and phone title layouts pass the overflow checks.
