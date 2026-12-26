import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PUBLIC_CARD_PAGE, SO_CLOSE, cardPageFor, defenceText, drillVerdict, gapLine, lineStake, savedWords, titleRules, titleWords, verdict } from '../src/words.js';
import { houseRival, rivalFromScores } from '../src/rival.js';
import { ARENA } from './helpers.mjs';

const kai = rivalFromScores({ tag: 'KAI', skills: [70, 71, 72, 73, 74], seed: 5, arena: ARENA });
const house = houseRival(5, ARENA);
const booked = (outcome, defences = 0, counted = true) => ({ outcome, counted, line: { champion: outcome === 'retires' || outcome === 'line-full' ? null : kai, defences } });

test('words: the gap line says who is ahead and by how much', () => {
  assert.equal(gapLine(340, 'KAI'), '+340 m ahead of KAI');
  assert.equal(gapLine(-220, 'HOUSE BOT'), '220 m behind HOUSE BOT');
  assert.equal(gapLine(1234.5, 'KAI'), '+1,230 m ahead of KAI');
  for (const none of [0, 3, -3]) assert.equal(gapLine(none, 'KAI'), 'Level with KAI');
});

test('words: the title names whoever holds the line, with height and wins', () => {
  const w = titleWords({ kind: 'line', rival: kai, defences: 2 });
  assert.deepEqual([w.label, w.name, w.meters, w.defences], ['KAI HOLDS THE LINE', 'KAI', '7,200 m', 2]);
  assert.match(w.note, /^2 wins\. One more and KAI retires undefeated\.$/);
  assert.match(titleWords({ kind: 'line', rival: kai, defences: 1 }).note, /^1 win\. 2 more/);
  const open = titleWords({ kind: 'line', rival: house });
  assert.deepEqual([open.label, open.name, open.defences], ['THE LINE IS OPEN', 'HOUSE BOT', null]);
  assert.match(titleWords({ kind: 'daily', rival: house, day: '2027-01-09' }).label, /DAILY CHALLENGE · 2027-01-09/);
  assert.equal(titleWords({ kind: 'link', rival: kai }).label, 'KAI CHALLENGES YOU');
  assert.match(defenceText('KAI', 0), /^New champion\./);
});

test('words: the title explains the kind of race that is on', () => {
  assert.match(titleRules('line', 'KAI')[2], /^The winner stays on\. 3 wins in a row/);
  assert.equal(titleRules('link', 'KAI')[0], 'KAI sent you this climb.');
  for (const kind of ['daily', 'link', 'seed', 'free']) assert.ok(!/stays on/.test(titleRules(kind, 'KAI').join(' ')), `${kind} has no line`);
});

test('words: each drill has one winner or a tie', () => {
  assert.deepEqual(drillVerdict(1, 80, 60, 'KAI'), { text: 'YOU TAKE AIM', side: 'player' });
  assert.deepEqual(drillVerdict(0, 10, 60, 'KAI'), { text: 'KAI KEEPS REACTION', side: 'rival' });
  assert.deepEqual(drillVerdict(4, 60, 60, 'KAI'), { text: 'TIMING IS A TIE', side: 'tie' });
});

test('words: the result leads with who won, and a near miss says so', () => {
  const line = { kind: 'line', rival: kai };
  const say = (margin, race = line, settled = null) => verdict({ win: margin > 0, margin }, race, settled);
  assert.deepEqual([say(300).title, say(300).tone], ['YOU TAKE THE LINE', 'win']);
  assert.equal(say(300, { kind: 'link', rival: kai }).title, 'YOU BEAT KAI');
  assert.equal(say(300, { kind: 'daily', rival: kai }).title, 'YOU LEAD THE DAILY');
  assert.deepEqual([say(-220).title, say(-220).sub, say(-220).tone], ['SO CLOSE: 220 m', 'KAI HOLDS THE LINE', 'close']);
  assert.equal(say(-SO_CLOSE).title, 'KAI HOLDS THE LINE', 'exactly 400 m is no near miss');
  assert.equal(say(0).title, 'DEAD EVEN');
  const last = say(-900, line, booked('retires'));
  assert.deepEqual([last.title, last.tone], ['KAI RETIRES UNDEFEATED', 'legend']);
  assert.match(say(-900, line, booked('holds', 2)).note, /One more and KAI retires/);
  assert.match(say(-900, line, booked('line-full')).note, /new line is open/);
  const moved = say(-900, line, booked('retires', 0, false));
  assert.deepEqual([moved.title, moved.note], ['KAI WINS THE RACE', 'The line has moved on since this run started.'], 'a run that was not booked says nothing about the line');
  const bot = say(-900, { kind: 'line', rival: { ...kai, tag: 'HOUSE BOT', house: true } }, { ...booked('house-holds'), champion: null, line: { champion: null } });
  assert.deepEqual([bot.title, bot.note], ['HOUSE BOT WINS', 'The line is still open.']);
});

test('words: nobody is told they hold the line when they do not', () => {
  const line = { kind: 'line', rival: kai };
  const win = { win: true, margin: 300 };
  const zed = { tag: 'ZED', skills: [90, 90, 90, 90, 90] };
  const settled = (o) => ({ outcome: 'takes', counted: true, won: true, champion: zed, line: { champion: zed, defences: 0 }, ...o });
  // The tenth run closes the line: the winner takes the run, not the line.
  const last = settled({ outcome: 'line-full', line: { champion: null, defences: 0 } });
  assert.equal(lineStake(line, win, last), 'last');
  assert.equal(verdict(win, line, last).title, 'YOU WIN THE LAST RUN');
  assert.equal(savedWords({ ...line, name: 'ZED', win: true, settled: last }), 'ZED wins the last run. A new line is open.');
  // A second window was faster and higher.
  const late = settled({ won: false, outcome: 'holds' });
  assert.equal(lineStake(line, win, late), null);
  assert.equal(verdict(win, line, late).title, 'YOU BEAT KAI');
  assert.equal(savedWords({ ...line, name: 'MIA', win: true, settled: late }), 'ZED took the line in the meantime and still holds it.');
  // The normal cases.
  assert.equal(lineStake(line, win, settled()), 'race');
  assert.match(savedWords({ ...line, name: 'ZED', win: true, settled: settled() }), /^ZED holds the line now/);
  assert.equal(lineStake({ kind: 'daily', rival: kai }, win, null), null);
  assert.equal(savedWords({ kind: 'daily', rival: kai, name: 'ZED', win: true, settled: null }), '');
});

test('words: the QR code points at a page that a phone can open', () => {
  for (const local of ['http://localhost:8080/index.html', 'http://127.0.0.1:8099/', 'file:///games/index.html', 'http://192.168.0.7:8080/', 'https://localhost/x/', 'nonsense']) {
    assert.equal(cardPageFor(local), PUBLIC_CARD_PAGE, local);
  }
  assert.equal(cardPageFor('https://play.example/game/index.html?seed=abc#x'), 'https://play.example/game/card.html');
  assert.equal(cardPageFor('https://play.example/game/'), 'https://play.example/game/card.html');
  assert.equal(cardPageFor('https://play.example/', 'https://booth.example/c/'), 'https://booth.example/c/card.html');
  assert.equal(cardPageFor('http://localhost/', 'https://booth.example/card.html'), 'https://booth.example/card.html');
});
