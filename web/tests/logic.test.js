// Run with: node --test web/tests
import test from 'node:test';
import assert from 'node:assert/strict';
import { cardParts, seatPosition, chipPlace, besideBoard, plateFit, lastMoves, seatLine, isOut, bigBlinds, raiseSizes, clampRaise, decisionKey, actionAsEvent, actionsByStreet,
         boardOn, formatChips, formatSeconds, toCall, connectionCheck, clearOfBoard, namedAfter, screenStaysOn } from '../logic.js';
import { LANGUAGES, translate, handName, eventKey, eventPieces, errorText, allKeys } from '../i18n.js';

test('cards are read from their two-letter codes', () => {
  assert.deepEqual(cardParts('Td'), { rank: '10', suit: '♦', red: true });
  assert.deepEqual(cardParts('As'), { rank: 'A', suit: '♠', red: false });
  assert.equal(cardParts('back'), null);
  assert.equal(cardParts('1s'), null);
  assert.equal(cardParts('Ax'), null);
  assert.equal(cardParts(null), null);
});

test('the viewer sits at the bottom and play goes clockwise', () => {
  const me = seatPosition(2, 2, 4);
  assert.ok(Math.abs(me.x - 50) < 1e-9 && me.y > 99);
  const next = seatPosition(3, 2, 4);          // acts after me: on my left
  assert.ok(next.x < 1 && Math.abs(next.y - 50) < 1e-9);
  const across = seatPosition(0, 2, 4);
  assert.ok(Math.abs(across.x - 50) < 1e-9 && across.y < 1);
  const before = seatPosition(1, 2, 4);        // acted before me: on my right
  assert.ok(before.x > 99);
  // Chips sit between the seat and the middle of the table.
  const chips = seatPosition(2, 2, 4, 0.5);
  assert.ok(chips.y > 50 && chips.y < me.y);
  // Every seat of a full table has its own place, inside the table.
  const places = new Set();
  for (let seat = 0; seat < 12; seat++) {
    const p = seatPosition(seat, 5, 12);
    assert.ok(p.x >= -1e-9 && p.x <= 100 + 1e-9 && p.y >= -1e-9 && p.y <= 100 + 1e-9);
    places.add(p.x.toFixed(3) + ',' + p.y.toFixed(3));
  }
  assert.equal(places.size, 12);
});

test('on a phone the seats are spaced evenly round the edge', () => {
  const tall = 1.6;
  // In pixels, for a ring 100 wide and 160 high.
  const places = [];
  for (let seat = 0; seat < 12; seat++) {
    const p = seatPosition(seat, 3, 12, 1, tall);
    places.push({ x: p.x, y: p.y * tall });
  }
  // The viewer stays at the bottom centre, the seat across at the top, and the
  // next to act on their left.
  assert.ok(Math.abs(places[3].x - 50) < 1e-6 && places[3].y > 159);
  assert.ok(Math.abs(places[9].x - 50) < 1e-6 && places[9].y < 1);
  assert.ok(places[4].x < 50);
  // Neighbours are about as far apart all the way round.
  const gaps = places.map((p, i) => Math.hypot(p.x - places[(i + 1) % 12].x, p.y - places[(i + 1) % 12].y));
  assert.ok(Math.max(...gaps) / Math.min(...gaps) < 1.1);
  // Equal angles would have bunched them at the ends.
  const even = [];
  for (let seat = 0; seat < 12; seat++) {
    const p = seatPosition(seat, 3, 12);
    even.push({ x: p.x, y: p.y * tall });
  }
  const evenGaps = even.map((p, i) => Math.hypot(p.x - even[(i + 1) % 12].x, p.y - even[(i + 1) % 12].y));
  assert.ok(Math.max(...evenGaps) / Math.min(...evenGaps) > 1.3);
  // A phone on its side: a wide oval, the same idea.
  const wide = [];
  for (let seat = 0; seat < 12; seat++) {
    const p = seatPosition(seat, 3, 12, 1, 0.6);
    wide.push({ x: p.x, y: p.y * 0.6 });
  }
  const wideGaps = wide.map((p, i) => Math.hypot(p.x - wide[(i + 1) % 12].x, p.y - wide[(i + 1) % 12].y));
  assert.ok(Math.max(...wideGaps) / Math.min(...wideGaps) < 1.1);
  // Given no shape (a wide screen) they are placed by equal angles, as before.
  assert.deepEqual(seatPosition(5, 3, 12, 1, null), seatPosition(5, 3, 12));
});

test('a bet lies just inside its seat, toward the middle', () => {
  const middle = { x: 400, y: 200 }, box = { width: 120, height: 80 };
  // Seat at the bottom: straight up, past the box's top edge.
  assert.deepEqual(chipPlace({ x: 400, y: 400 }, middle, box, 20), { x: 400, y: 340 });
  // Seat on the left: straight right, past its side.
  assert.deepEqual(chipPlace({ x: 0, y: 200 }, middle, box, 20), { x: 80, y: 200 });
  // Seat at a corner: leaves through whichever edge comes first, never inside the box.
  const corner = chipPlace({ x: 100, y: 380 }, middle, box, 20);
  assert.ok(corner.x > 100 && corner.y < 380);
  assert.ok(Math.abs(corner.x - 100) >= 60 || Math.abs(corner.y - 380) >= 40);
  // A table so small the seat covers the middle: stop there, do not shoot past.
  const tiny = chipPlace({ x: 400, y: 230 }, middle, box, 0);
  assert.deepEqual(tiny, { x: 400, y: 200 });
  assert.deepEqual(chipPlace(middle, middle, box, 20), middle);
});

test('chips make way for the cards in the middle of the table', () => {
  const chips = (x, y) => ({ x, y, width: 50, height: 20 });
  const board = { x: 400, y: 200, width: 200, height: 60 };
  const away = { x: 0, y: 0, width: 100, height: 60 };       // their player's plate, nowhere near
  // Clear of the cards: they stay where they are.
  assert.deepEqual(besideBoard(chips(200, 200), board, away, 4), { x: 200, y: 200 });
  assert.deepEqual(besideBoard(chips(400, 100), board, away, 4), { x: 400, y: 100 });
  // On them: out by the nearest way, with the gap.
  assert.deepEqual(besideBoard(chips(400, 185), board, away, 4), { x: 400, y: 156 });
  assert.deepEqual(besideBoard(chips(410, 215), board, away, 4), { x: 410, y: 244 });
  assert.deepEqual(besideBoard(chips(290, 185), board, away, 4), { x: 271, y: 185 });
  assert.deepEqual(besideBoard(chips(510, 215), board, away, 4), { x: 529, y: 215 });
  // Only just too close still counts.
  assert.deepEqual(besideBoard(chips(272, 200), board, away, 4), { x: 271, y: 200 });
  assert.deepEqual(besideBoard(chips(271, 200), board, away, 4), { x: 271, y: 200 });
  // Not onto their player's plate, unless there is no other way.
  assert.deepEqual(besideBoard(chips(290, 185), board, { x: 200, y: 200, width: 100, height: 60 }, 4), { x: 290, y: 156 });
  assert.deepEqual(besideBoard(chips(290, 185), board, { x: 280, y: 180, width: 200, height: 100 }, 4), { x: 271, y: 185 });
});

test('plates shrink just enough that no two of them touch', () => {
  const at = (x, y, width = 100, height = 60) => ({ x, y, width, height });
  assert.equal(plateFit([], 6, 0.5), 1);
  assert.equal(plateFit([at(0, 0)], 6, 0.5), 1);
  // Apart sideways, or one above the other: either is enough.
  assert.equal(plateFit([at(0, 0), at(106, 0)], 6, 0.5), 1);
  assert.equal(plateFit([at(0, 0), at(10, 66)], 6, 0.5), 1);
  // Too close: 86 px between centres leaves room for 80 px of plate.
  assert.equal(plateFit([at(0, 0), at(86, 0)], 6, 0.5), 0.8);
  // The easier way out is taken, the worst pair decides, sizes may differ.
  assert.equal(plateFit([at(0, 0), at(86, 60)], 6, 0.5), 0.9);
  assert.equal(plateFit([at(0, 0), at(86, 0), at(300, 0), at(376, 0)], 6, 0.5), 0.7);
  assert.equal(plateFit([at(0, 0, 140), at(114, 0, 100)], 6, 0.5), 0.9);
  // Never less than the least.
  assert.equal(plateFit([at(0, 0), at(10, 0)], 6, 0.5), 0.5);

  // The size it gives does fit: 12 seats on an oval, whatever the table's shape.
  for (const [width, height] of [[560, 330], [330, 560], [420, 300]]) {
    const plates = [...Array(12).keys()].map((seat) => {
      const p = seatPosition(seat, 0, 12);
      return { x: p.x / 100 * width, y: p.y / 100 * height, width: 140, height: 62 };
    });
    const fit = plateFit(plates, 6, 0.1);
    assert.ok(fit > 0.3 && fit < 1);
    plates.forEach((a, i) => plates.slice(0, i).forEach((b) => {
      assert.ok(Math.abs(a.x - b.x) >= 140 * fit + 5.99 || Math.abs(a.y - b.y) >= 62 * fit + 5.99);
    }));
  }
});

test('plates at the sides make way for the cards in the middle', () => {
  const at = (x, y, width = 80, height = 80) => ({ x, y, width, height });
  const board = { x: 180, y: 150, width: 180, height: 40 };          // from 90 to 270
  const clear = (...plates) => clearOfBoard(plates, board, 4, 0, 360);
  // None of them over the board: nobody moves, however far they reach in.
  assert.deepEqual(clear(at(180, 300), at(50, 50), at(310, 50)), [180, 50, 310]);
  // One is: it moves out, just clear of the board, and so do the others that
  // reach in as far, so that they still stand in line. Yours stays.
  assert.deepEqual(clear(at(180, 300), at(50, 260), at(50, 120), at(310, 120), at(310, 260)), [180, 46, 46, 314, 314]);
  assert.deepEqual(clear(at(180, 20), at(60, 120), at(20, 200)), [180, 46, 20]);
  // Not past the edge of the table, even if a little stays covered.
  assert.deepEqual(clear(at(60, 150, 100), at(300, 150, 100)), [50, 310]);
  // Only just too close counts; a plate in the middle, above or below, has no side to go to.
  assert.deepEqual(clear(at(46, 150), at(47, 150)), [46, 46]);
  assert.deepEqual(clear(at(180, 200), at(100, 200)), [180, 100]);
  assert.deepEqual(clearOfBoard([], board, 4, 0, 360), []);
});

test('a table named after a player fits, however long the name', () => {
  const zh = (name) => translate('zh', 'create.default', { name }), en = (name) => translate('en', 'create.default', { name });
  assert.equal(namedAfter('小明', zh, 24), '小明 的牌桌');
  assert.equal(namedAfter('Bryan', en, 24), 'Bryan’s table');
  assert.equal(namedAfter('二十个字的名字也放得下二十个字的名字也放', zh, 24), '二十个字的名字也放得下二十个字的名字也放 的牌桌');
  assert.equal(namedAfter('这个名字真的有二十四个字那么长这个名字真的有二十', zh, 24), '这个名字真的有二十四个字那么长这个名字… 的牌桌');
  assert.equal(namedAfter('Maximilian the Magnifice', en, 24), 'Maximilian the…’s table');    // no gap before the dots
  assert.equal(namedAfter('😀'.repeat(12), en, 24), '😀'.repeat(7) + '…’s table');             // no half of a face
  for (const words of [zh, en]) for (let n = 1; n <= 24; n++) for (const letter of ['字', 'x', ' y']) {
    const name = namedAfter(letter.repeat(n).trim().slice(0, 24), words, 24);
    assert.ok(name.length <= 24 && name.length > 4, name);
  }
});

test('the screen stays on while there is something to play', () => {
  const minute = 60000, seated = { you: 1, stage: 'flop', seats: [{}, { name: 'Ann' }] };
  assert.equal(screenStaysOn(seated, 100 * minute, 100 * minute), true);
  assert.equal(screenStaysOn(seated, 104 * minute, 100 * minute), true);      // talking between hands
  assert.equal(screenStaysOn(seated, 105 * minute, 100 * minute), false);     // nothing for a while: as the phone likes
  assert.equal(screenStaysOn({ ...seated, game_over: true }, 0, 0), false);
  assert.equal(screenStaysOn({ ...seated, seats: [{}, { idle: true }] }, 0, 0), false);
  assert.equal(screenStaysOn(null, 0, 0), false);                             // in the lobby
  assert.equal(screenStaysOn({ you: -1, seats: [] }, 0, 0), false);
});

test('the last move of each player is that of the round now running', () => {
  const log = [
    { kind: 'join', name: 'Ann' },
    { kind: 'hand_start', name: 'Cid', hand: 3 },
    { kind: 'small_blind', name: 'Ann', amount: 1 },
    { kind: 'big_blind', name: 'Bob', amount: 2 },
    { kind: 'raise', name: 'Cid', amount: 6, allin: false },
  ];
  assert.deepEqual([...lastMoves(log)].sort(), [['Ann', 'small_blind'], ['Bob', 'big_blind'], ['Cid', 'raise']]);
  // What they do next takes the place of the blind; talk and returns do not count.
  log.push({ kind: 'call', name: 'Ann', amount: 5, allin: false }, { kind: 'return', name: 'Ann' });
  assert.equal(lastMoves(log).get('Ann'), 'call');
  assert.equal(lastMoves(log).get('Bob'), 'big_blind');
  // New cards: a new round, nobody has done anything yet.
  log.push({ kind: 'flop', cards: ['Kd', '9d', '9s'] });
  assert.equal(lastMoves(log).size, 0);
  log.push({ kind: 'check', name: 'Ann' });
  assert.deepEqual([...lastMoves(log)], [['Ann', 'check']]);
  // Nor is anything left of a hand that is over.
  assert.equal(lastMoves([...log, { kind: 'hand_over', next_hand_in: 5 }]).size, 0);
  assert.equal(lastMoves([...log, { kind: 'hand_cancelled' }]).size, 0);
  assert.equal(lastMoves([]).size, 0);
});

test('the line under a name says the one thing that matters most', () => {
  const seat = (more) => ({ seat: 1, name: 'Bob', stack: 180, bet: 0, status: 'active', ...more });
  const table = (more) => ({ stage: 'flop', you: 0, turn: 0, blinds: [1, 2], ...more });
  const line = (state, s, move) => { const { key, style, n, hand } = seatLine(state, s, move); return [key, style, n, hand]; };

  // What they just did, with what lies in front of them this round.
  assert.deepEqual(line(table(), seat({ bet: 12 }), 'call'), ['action.call', '', 12, '']);
  assert.deepEqual(line(table(), seat({ bet: 12 }), 'bet'), ['action.bet', '', 12, '']);
  assert.deepEqual(line(table(), seat({ bet: 40 }), 'raise'), ['action.raise', '', 40, '']);
  assert.deepEqual(line(table(), seat(), 'check'), ['action.check', '', 0, '']);
  assert.deepEqual(line(table(), seat({ bet: 1 }), 'small_blind'), ['line.small_blind', '', 1, '']);
  assert.deepEqual(line(table(), seat({ bet: 2 }), 'big_blind'), ['line.big_blind', '', 2, '']);
  // A page opened in the middle of a hand has not heard the move: the bet still shows.
  assert.deepEqual(line(table(), seat({ bet: 12 }), undefined), ['action.bet', '', 12, '']);
  // Nothing yet this round: how deep they are.
  assert.deepEqual(line(table(), seat(), undefined), ['line.blinds', 'quiet', 90, '']);

  // Their turn comes before what they did earlier; for you it is "your turn".
  assert.deepEqual(line(table({ turn: 1 }), seat({ bet: 2 }), 'big_blind'), ['line.turn', 'turn', 0, '']);
  assert.deepEqual(line(table({ turn: 1, you: 1 }), seat(), undefined), ['line.turn.you', 'turn', 0, '']);

  // All in: how much, as long as it lies there; later just that they are.
  assert.deepEqual(line(table(), seat({ stack: 0, bet: 180, status: 'allin' }), 'call'), ['action.allin', 'allin', 180, '']);
  assert.deepEqual(line(table({ stage: 'river' }), seat({ stack: 0, status: 'allin' }), undefined), ['status.allin', 'allin', 0, '']);

  // Out of the hand, and a lost connection that may still come back.
  assert.deepEqual(line(table(), seat({ status: 'folded', bet: 2 }), 'fold'), ['status.folded', 'quiet', 0, '']);
  assert.deepEqual(line(table(), seat({ status: 'sitting_out' }), undefined), ['status.sitting_out', 'quiet', 0, '']);
  assert.deepEqual(line(table({ turn: 1 }), seat({ status: 'disconnected', reconnect_in: 41 }), 'call'), ['status.away', 'away', 41, '']);
  assert.deepEqual(line(table({ stage: 'waiting', turn: -1 }), seat({ status: 'disconnected', reconnect_in: 41 }), undefined),
                   ['status.disconnected', 'quiet', 0, '']);
  // Gone while it is someone else's turn: their cards stay, nobody counts yet.
  assert.deepEqual(line(table(), seat({ status: 'disconnected', in_hand: true, bet: 12 }), 'call'), ['status.disconnected', 'away', 0, '']);
  assert.deepEqual(line(table(), seat({ status: 'left', in_hand: true, stack: 0 }), 'call'), ['status.left', 'away', 0, '']);
  assert.deepEqual(line(table(), seat({ status: 'disconnected' }), 'fold'), ['status.disconnected', 'quiet', 0, '']);

  // Everyone all-in and the hands turned up: what each one makes so far.
  const open = table({ turn: -1 });
  assert.deepEqual(line(open, seat({ status: 'allin', stack: 0, bet: 90, hand: 'Flush' }), 'call'), ['line.hand', 'allin', 0, 'Flush']);
  assert.deepEqual(line(open, seat({ status: 'active', stack: 40, bet: 90, hand: 'One pair' }), 'raise'), ['line.hand', '', 0, 'One pair']);
  assert.deepEqual(line(open, seat({ status: 'disconnected', in_hand: true, stack: 0, hand: 'One pair' }), 'call'), ['line.hand', 'allin', 0, 'One pair']);

  // Between hands: who won what with which hand, the hands that were shown, the rest.
  const over = table({ stage: 'waiting', turn: -1, result: [{ seat: 1, name: 'Bob', amount: 96, hand: 'Flush' }] });
  assert.deepEqual(line(over, seat({ status: 'ready', hand: 'Flush' }), undefined), ['line.won.hand', 'won', 96, 'Flush']);
  assert.deepEqual(line({ ...over, result: [{ seat: 1, name: 'Bob', amount: 96 }] }, seat({ status: 'ready' }), undefined), ['line.won', 'won', 96, '']);
  assert.deepEqual(line(over, seat({ seat: 2, status: 'ready', hand: 'Two pair' }), undefined), ['line.hand', '', 0, 'Two pair']);
  assert.deepEqual(line(over, seat({ seat: 2, status: 'busted', stack: 0, hand: 'Two pair' }), undefined), ['status.busted', 'quiet', 0, '']);
  assert.deepEqual(line(over, seat({ seat: 2, status: 'ready', stack: 25 }), undefined), ['line.blinds', 'quiet', 13, '']);
});

test('every line a plate can show has its words in both languages', () => {
  const statuses = ['active', 'allin', 'folded', 'sitting_out', 'ready', 'idle', 'disconnected', 'busted', 'left'];
  const moves = [undefined, 'small_blind', 'big_blind', 'fold', 'check', 'call', 'bet', 'raise'];
  for (const status of statuses) for (const move of moves) for (const bet of [0, 7]) for (const stage of ['waiting', 'turn']) for (const turn of [0, 1])
    for (const hand of ['', 'Flush']) for (const result of [undefined, [{ seat: 0, amount: 5 }], [{ seat: 0, amount: 5, hand: 'Flush' }]]) for (const reconnect_in of [undefined, 9]) for (const in_hand of ['disconnected', 'left'].includes(status) ? [undefined, true] : [undefined]) {
      const { key } = seatLine({ stage, turn, you: 0, blinds: [1, 2], result }, { seat: 0, name: 'Ann', stack: 9, bet, status, hand, reconnect_in, in_hand }, move);
      for (const lang of ['en', 'zh']) assert.ok(translate(lang, key, { n: 5, hand: 'x' }) !== key && !/\{/.test(translate(lang, key, { n: 5, hand: 'x' })), `${lang} ${key}`);
    }
  assert.ok(isOut({ status: 'folded' }) && isOut({ status: 'busted' }) && !isOut({ status: 'active' }) && !isOut({ status: 'allin' }) && !isOut({ status: 'ready' }));
  assert.ok(isOut({ status: 'disconnected' }) && !isOut({ status: 'disconnected', in_hand: true }) && !isOut({ status: 'left', in_hand: true }));
});

test('a stack in big blinds is a whole number, or has one decimal when short', () => {
  assert.equal(bigBlinds(200, 2), 100);
  assert.equal(bigBlinds(1985, 10), 199);
  assert.equal(bigBlinds(9, 2), 4.5);
  assert.equal(bigBlinds(0, 2), 0);
  assert.equal(bigBlinds(5, 0), 5);
});

test('raise sizes follow the pot and stay inside what the server allows', () => {
  // 20 in the pot, nobody has bet: half pot is 10, pot is 20.
  let state = { pot: 20, current_bet: 0, actions: { check: true, call: 0, raise: { min: 2, max: 190 } } };
  assert.deepEqual(raiseSizes(state), { min: 2, max: 190, half: 10, pot: 20 });
  // Facing a bet of 10 into 20 (pot is now 30): a pot-sized raise calls 10 and adds 40.
  state = { pot: 30, current_bet: 10, actions: { check: false, call: 10, raise: { min: 20, max: 190 } } };
  assert.deepEqual(raiseSizes(state), { min: 20, max: 190, half: 30, pot: 50 });
  // A short stack: everything is capped at all-in.
  state = { pot: 100, current_bet: 0, actions: { check: true, call: 0, raise: { min: 2, max: 30 } } };
  assert.deepEqual(raiseSizes(state), { min: 2, max: 30, half: 30, pot: 30 });
  assert.equal(raiseSizes({ pot: 100, current_bet: 50, actions: { call: 50, raise: null } }), null);
  assert.equal(raiseSizes({ pot: 100 }), null);

  const range = { min: 4, max: 60 };
  assert.equal(clampRaise('12', range), 12);
  assert.equal(clampRaise(1, range), 4);
  assert.equal(clampRaise(999, range), 60);
  assert.equal(clampRaise('abc', range), 4);
  assert.equal(clampRaise(12.6, range), 13);
});

test('what there is left to call, on your turn and before it', () => {
  const state = (me, rest = {}) => ({ stage: 'flop', you: 1, current_bet: 20, ...rest,
                                      seats: [{ status: 'active', bet: 20, stack: 80 }, { status: 'active', ...me }] });
  assert.equal(toCall(state({ bet: 0, stack: 100 })), 20);
  assert.equal(toCall(state({ bet: 5, stack: 95 })), 15);              // part of it is already in
  assert.equal(toCall(state({ bet: 20, stack: 80 })), 0);              // matched
  assert.equal(toCall(state({ bet: 0, stack: 12 })), 12);              // all that is left
  assert.equal(toCall(state({ bet: 0, stack: 100 }, { current_bet: 0 })), 0);
  assert.equal(toCall(state({ bet: 0, stack: 100 }, { actions: { call: 20 } })), 20);
  assert.equal(toCall(state({ bet: 0, stack: 100 }, { current_bet: 0, actions: { check: true } })), 0);
  assert.equal(toCall(state({ status: 'folded', bet: 0, stack: 100 })), 0);
  assert.equal(toCall(state({ status: 'allin', bet: 10, stack: 0 })), 0);
  assert.equal(toCall(state({ bet: 0, stack: 100 }, { stage: 'waiting' })), 0);
  assert.equal(toCall(null), 0);
  assert.equal(toCall({ stage: 'flop', you: null, seats: [] }), 0);    // not at the table
});

test('a new decision is told apart from the same one sent again', () => {
  const state = { hand: 3, stage: 'flop', current_bet: 10, actions: { call: 10, raise: { min: 20, max: 190 } } };
  const key = decisionKey(state);
  assert.equal(decisionKey({ ...state, pot: 99 }), key);          // someone else's news
  assert.notEqual(decisionKey({ ...state, current_bet: 30 }), key);
  assert.notEqual(decisionKey({ ...state, stage: 'turn' }), key);
  assert.equal(decisionKey({ hand: 3, stage: 'flop' }), '');
});

test('a finished hand is grouped by street', () => {
  const summary = {
    board: ['Ah', 'Kd', '2c', '9s'],
    actions: [
      { street: 'preflop', name: 'A', action: 'small_blind', amount: 1 },
      { street: 'preflop', name: 'B', action: 'big_blind', amount: 2 },
      { street: 'preflop', name: 'A', action: 'call', amount: 1 },
      { street: 'flop', name: 'B', action: 'bet', amount: 4, to: 4 },
      { street: 'flop', name: 'A', action: 'raise', amount: 12, to: 12, allin: true },
      { street: 'turn', name: 'B', action: 'fold', amount: 0, reason: 'timeout' },
    ],
  };
  const groups = actionsByStreet(summary);
  assert.deepEqual(groups.map((g) => [g.street, g.actions.length]), [['preflop', 3], ['flop', 2], ['turn', 1]]);
  assert.deepEqual(boardOn('preflop', summary.board), []);
  assert.deepEqual(boardOn('flop', summary.board), ['Ah', 'Kd', '2c']);
  assert.deepEqual(boardOn('turn', summary.board), ['Ah', 'Kd', '2c', '9s']);
  // A raise is worded by what it was raised TO, as in the live log.
  assert.deepEqual(actionAsEvent(summary.actions[4]), { kind: 'raise', name: 'A', amount: 12, allin: true });
  assert.deepEqual(actionAsEvent(summary.actions[5]), { kind: 'fold', name: 'B', amount: 0, allin: false, reason: 'timeout' });
  assert.deepEqual(actionsByStreet({}), []);
});

test('numbers and clocks', () => {
  assert.equal(formatChips(1234567), '1,234,567');
  assert.equal(formatSeconds(299.2), '5:00');
  assert.equal(formatSeconds(7), '0:07');
  assert.equal(formatSeconds(-3), '0:00');
});

test('both languages have every string, with the same placeholders', () => {
  assert.deepEqual(LANGUAGES, ['en', 'zh']);
  const holes = (s) => (s.match(/\{\w+\}/g) || []).sort().join(' ');
  assert.deepEqual(allKeys('zh').sort(), allKeys('en').sort());
  for (const key of allKeys('en')) {
    assert.equal(holes(translate('zh', key)), holes(translate('en', key)), key);
  }
});

test('events are worded in either language', () => {
  const text = (lang, event) => eventPieces(lang, event).map((p) => (typeof p === 'string' ? p : '[' + p.cards.join(' ') + ']')).join('');
  const raise = { kind: 'raise', name: 'Bob', amount: 20, allin: false, text: 'Bob raises to 20' };
  assert.equal(text('en', raise), 'Bob raises to 20');
  assert.equal(text('zh', raise), 'Bob 加注到 20');
  assert.equal(text('zh', { ...raise, allin: true }), 'Bob 加注到 20（全下）');
  assert.equal(text('en', { kind: 'call', name: 'Al', amount: 8, allin: true }), 'Al calls 8 and is all-in');
  assert.equal(text('zh', { kind: 'flop', cards: ['Qh', '8h', '4s'] }), '翻牌：[Qh 8h 4s]');
  assert.equal(text('en', { kind: 'show', name: 'Al', cards: ['As', 'Ad'], hand: 'One pair' }), 'Al shows [As Ad] — One pair');
  assert.equal(text('zh', { kind: 'show', name: 'Al', cards: ['As', 'Ad'], hand: 'One pair' }), 'Al 亮牌 [As Ad]，一对');
  assert.equal(text('zh', { kind: 'win', name: 'Al', amount: 40, hand: 'Full house' }), 'Al 赢得 40（葫芦）');
  assert.equal(text('zh', { kind: 'win', name: 'Al', amount: 3, hand: '' }), 'Al 赢得 3');
  assert.equal(text('zh', { kind: 'hand_start', hand: 7, name: 'Al' }), '第 7 手，庄家 Al');
  assert.equal(text('zh', { kind: 'joined', name: 'Al', next_hand: true }), 'Al 入座（下一手开始参与）');
  assert.equal(text('zh', { kind: 'fold', name: 'Al', reason: 'disconnected' }), 'Al 弃牌（掉线）');
  assert.equal(text('en', { kind: 'check', name: 'Al', reason: 'timeout' }), 'Al checks (out of time)');
  assert.equal(text('zh', { kind: 'disconnected', name: 'Al', grace: 30 }), 'Al 掉线了，30 秒内回来可以继续这一手');
  assert.equal(text('zh', { kind: 'disconnected', name: 'Al', grace: 30, later: false }), 'Al 掉线了，30 秒内回来可以继续这一手');
  assert.equal(text('zh', { kind: 'disconnected', name: 'Al', grace: 30, later: true }), 'Al 掉线了，牌先留着，轮到时再等 30 秒');
  assert.equal(text('en', { kind: 'disconnected', name: 'Al' }), 'Al disconnected');
  assert.equal(text('zh', { kind: 'runout', text: 'No more betting' }), '没有人能再下注了：亮出手牌，发完公共牌');
  assert.equal(text('zh', { kind: 'seat_freed', name: 'Al' }), 'Al 离开太久，座位已空出，筹码会保留');
  assert.equal(text('zh', { kind: 'host_taken', name: 'Al', from: 'Bo' }), 'Bo 没有反应，Al 接任房主');
  assert.equal(text('en', { kind: 'back', name: 'Al', next_hand: true }), 'Al is back (plays from the next hand)');
  assert.equal(text('zh', { kind: 'game_over', name: 'Al' }), 'Al 结束了牌局');
  assert.equal(text('en', { kind: 'new_game', name: 'Al', amount: 200 }), 'Al started a new game: everyone has 200 chips');
  assert.equal(text('zh', { kind: 'hand_cancelled', hand: 4 }), '第 4 手作废，下注已退回');
  assert.equal(text('zh', { kind: 'uncalled', name: 'Al', amount: 58 }), '没人跟注的 58 退回给 Al');
  assert.equal(text('en', { kind: 'uncalled', name: 'Al', amount: 58 }), 'Uncalled bet of 58 returned to Al');
  assert.equal(text('zh', { kind: 'bot_added', name: 'RL 1', by: 'Al', style: 'rl' }), 'Al 添加了机器人 RL 1');
  assert.equal(text('en', { kind: 'bot_added', name: 'RL 1', by: 'Al', next_hand: true }),
               'Al added the bot RL 1 (plays from the next hand)');
  assert.equal(text('zh', { kind: 'bot_removed', name: 'RL 1', by: 'Al' }), 'Al 移除了机器人 RL 1');
  // A kind this page has never heard of: show the server's own line.
  assert.equal(eventKey({ kind: 'rabbit_hunt' }), null);
  assert.equal(text('zh', { kind: 'rabbit_hunt', text: 'Bob peeks' }), 'Bob peeks');
  assert.equal(text('zh', { text: 'An old server' }), 'An old server');
  // An unknown reason falls back to the plain wording.
  assert.equal(text('en', { kind: 'fold', name: 'Al', reason: 'new_reason' }), 'Al folds');
});

test('hand names and errors', () => {
  assert.equal(handName('zh', 'Straight flush'), '同花顺');
  assert.equal(handName('zh', 'Royal something'), 'Royal something');
  assert.equal(handName('en', ''), '');
  assert.equal(errorText('zh', { code: 'not_your_turn', message: 'it is not your turn' }), '还没轮到你。');
  // No wording for this code: the server's own message is better than nothing.
  assert.equal(errorText('zh', { code: 'bad_action', message: 'raise must be to between 4 and 60' }),
               'raise must be to between 4 and 60');
  assert.equal(errorText('en', { message: 'something else' }), 'something else');
  assert.equal(errorText('zh', { code: 'not_alone', message: 'x' }), '只有桌上除了你都是机器人时才能这样做。');
  assert.equal(errorText('zh', { code: 'password_wait', message: 'x' }), '密码错太多次了，过一分钟再试。');
  assert.equal(errorText('zh', { code: 'too_many_tables', message: 'x' }), '你开的桌已经够多了。没有人的桌过一会儿会自动关掉。');
});

test('leaving, removal and votes are worded', () => {
  assert.equal(eventKey({ kind: 'left', name: 'Ann' }), 'event.left');
  assert.equal(eventKey({ kind: 'fold', name: 'Ann', reason: 'left' }), 'event.fold.left');
  assert.equal(eventKey({ kind: 'fold', name: 'Ann', reason: 'kicked' }), 'event.fold.kicked');
  assert.equal(eventKey({ kind: 'vote_started', vote: 'end' }), 'event.vote_started.end');
  assert.equal(eventKey({ kind: 'vote_started', vote: 'new' }), 'event.vote_started.new');
  assert.equal(eventKey({ kind: 'game_over', name: 'Ann', vote: true }), 'event.game_over.vote');
  assert.equal(eventKey({ kind: 'game_over', name: 'Ann', vote: false }), 'event.game_over');
  assert.equal(eventKey({ kind: 'new_game', name: 'Ann', amount: 200, vote: true }), 'event.new_game.vote');
  assert.deepEqual(eventPieces('zh', { kind: 'vote_started', vote: 'new', name: 'Ann', seconds: 60 }),
                   ['Ann 提议重新开始：桌上所有人需在 60 秒内同意']);
  assert.equal(errorText('zh', { code: 'vote_open', message: 'x' }), '已经有一个投票在进行，请先表态。');
});

test('the host, coming back and buying in again are worded', () => {
  assert.equal(eventKey({ kind: 'kicked', name: 'Bob' }), 'event.kicked');
  assert.equal(eventKey({ kind: 'kicked', name: 'Bob', by: 'Ann' }), 'event.kicked.by');
  assert.equal(eventKey({ kind: 'returned', name: 'Bob', amount: 50, next_hand: true }), 'event.returned.next');
  assert.deepEqual(eventPieces('zh', { kind: 'returned', name: 'Bob', amount: 50, next_hand: false }),
                   ['Bob 回来了，带着 50 筹码']);
  assert.deepEqual(eventPieces('en', { kind: 'rebuy', name: 'Bob', amount: 200 }), ['Bob buys in again for 200 chips']);
  assert.deepEqual(eventPieces('zh', { kind: 'host', name: 'Ann' }), ['Ann 现在是房主：负责发牌和管理机器人']);
  assert.equal(errorText('zh', { code: 'not_host', message: 'only the host (Ann) can deal' }), '只有房主可以这样做。');
});

test('a dead connection is noticed by asking the server', () => {
  const at = (now, more) => connectionCheck({ now, open: true, started: 0, heard: 0, asked: 0, ...more });
  assert.equal(at(100000, { heard: 90000 }), 'ok');                       // heard from it lately
  assert.equal(at(105000, { heard: 90000 }), 'ask');                      // quiet for 15 s
  assert.equal(at(109000, { heard: 90000, asked: 105000 }), 'ok');        // give it a moment
  assert.equal(at(110000, { heard: 90000, asked: 105000 }), 'lost');      // no answer in 5 s
  assert.equal(at(110000, { heard: 105100, asked: 105000 }), 'ok');       // it answered
  assert.equal(at(9000, { open: false }), 'ok');                          // still connecting
  assert.equal(at(10000, { open: false }), 'lost');
});
