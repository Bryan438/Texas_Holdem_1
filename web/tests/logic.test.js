// Run with: node --test web/tests
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardParts, seatPlaces, lastMoves, seatLine, isOut, raiseSizes, clampRaise, decisionKey, actionAsEvent, actionsByStreet, boardOn,
         formatChips, formatSeconds, money, signedMoney, tableNumber, timeOfDay, toCall, connectionCheck, retryAfter, neverArrived, namedAfter, screenStaysOn,
         cardsOnLeaving, tableKey, withSecret } from '../logic.js';
import { LANGUAGES, translate, handName, eventKey, eventPieces, errorText, allKeys } from '../i18n.js';
import { portrait, seedOf, FACES } from '../avatar.js';

test('cards are read from their two-letter codes', () => {
  assert.deepEqual(cardParts('Td'), { rank: '10', suit: '♦', red: true });
  assert.deepEqual(cardParts('As'), { rank: 'A', suit: '♠', red: false });
  assert.equal(cardParts('back'), null);
  assert.equal(cardParts('1s'), null);
  assert.equal(cardParts('Ax'), null);
  assert.equal(cardParts(null), null);
});

test('the viewer sits at the bottom and play goes clockwise', () => {
  for (const narrow of [false, true]) for (let count = 1; count <= 12; count++) for (let you = 0; you < count; you++) {
    const places = seatPlaces(you, count, narrow), where = (after) => places[(you + after) % count];
    assert.equal(places.length, count);
    assert.deepEqual(where(0), { side: 'bottom', at: 50, chips: '' });
    if (count > 3) {
      assert.ok(where(1).side === 'left' || (where(1).side === 'bottom' && where(1).at < 50), 'the next to act is on your left');
      assert.ok(where(count - 1).side === 'right' || (where(count - 1).side === 'bottom' && where(count - 1).at > 50), 'who acted before you is on your right');
    }
    // The way round: along the lower edge to the left, up, across, and down again.
    const angle = ({ side, at }) => ({ bottom: at <= 50 ? 50 - at : 500 - at, left: 200 - at, top: 200 + at, right: 300 + at })[side];
    for (let i = 1; i < count; i++) assert.ok(angle(where(i)) > angle(where(i - 1)), `${count} players, ${i} after you`);
    // The right half is the left one in a mirror.
    const other = { left: 'right', right: 'left', top: 'top', bottom: 'bottom' };
    for (let i = 1; i < count; i++) {
      const a = where(i), b = where(count - i), upright = a.side === 'left' || a.side === 'right';
      assert.deepEqual([b.side, b.at], [other[a.side], upright ? a.at : 100 - a.at]);
    }
  }
});

test('no two players share a place, however many there are', () => {
  for (const narrow of [false, true]) for (let count = 2; count <= 12; count++) {
    const places = seatPlaces(1, count, narrow);
    for (const side of ['left', 'right', 'top', 'bottom']) {
      const on = places.filter((p) => p.side === side).map((p) => p.at).sort((a, b) => a - b);
      // A plate with its cards and tab needs about a fifth of a side, and more of a wide table's edge.
      for (let i = 1; i < on.length; i++) assert.ok(on[i] - on[i - 1] >= (narrow ? 17 : 25), `${count} players: ${on} on the ${side}`);
      for (const at of on) assert.ok(at >= 12 && at <= 88);
    }
    if (narrow) assert.ok(places.filter((p) => p.side === 'top').length <= 1 && places.filter((p) => p.side === 'bottom').length === 1);
  }
  // Not at the table yet, or a table of a size nobody planned for: a place all the same.
  assert.equal(seatPlaces(-1, 4)[0].side, 'bottom');
  assert.deepEqual(seatPlaces(0, 0), [{ side: 'bottom', at: 50, chips: '' }]);
  for (const place of seatPlaces(0, 15)) assert.ok(place.side);
});

test('a bet keeps clear of the board, on the side of the middle', () => {
  const chips = (count, seat) => seatPlaces(0, count)[seat].chips;
  assert.equal(chips(11, 3), 'under');             // level with the board: under the cards
  assert.equal(chips(11, 8), 'under');
  assert.equal(chips(6, 1), '');
  assert.equal(chips(8, 3), '');                   // the left half of the upper edge: after the cards
  assert.equal(chips(8, 5), 'before');             // the right half: before them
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

test('getting up asks first only while cards of yours are in play', () => {
  const at = (stage, status, turn = 1) => cardsOnLeaving({ stage, turn, you: 1, seats: [{ status: 'active' }, { status }] });
  for (const status of ['ready', 'busted', 'idle']) assert.equal(at('waiting', status, -1), null, status);
  for (const status of ['folded', 'sitting_out', 'idle']) assert.equal(at('flop', status, 0), null, status);
  // Somebody else's turn or yours: leaving folds either way.
  assert.equal(at('preflop', 'active'), 'fold');
  assert.equal(at('river', 'active', 0), 'fold');
  // All-in, or called by someone who is while the board is dealt out: nothing to fold.
  assert.equal(at('flop', 'allin', 0), 'stay');
  assert.equal(at('turn', 'allin', -1), 'stay');
  assert.equal(at('turn', 'active', -1), 'stay');
  assert.equal(cardsOnLeaving(null), null);
  assert.equal(cardsOnLeaving({ stage: 'flop', turn: 0, you: -1, seats: [{ status: 'active' }] }), null);
  for (const lang of LANGUAGES) for (const cards of ['fold', 'stay']) assert.notEqual(translate(lang, 'confirm.leave.' + cards), 'confirm.leave.' + cards);
});

test('a table is known again by its number and when it was opened', () => {
  const main = { id: 1, opened: 100 }, mine = { id: 2, opened: 105 }, theirs = { id: 3, opened: 110 };
  let secrets = withSecret({}, [main], { table: 2, opened: 105, key: 'a' });
  assert.deepEqual(secrets, { [tableKey(2, 105)]: 'a' });
  assert.equal(secrets[tableKey(theirs.id, theirs.opened)], undefined);
  // A second one of ours; the first is still on the list.
  secrets = withSecret(secrets, [main, mine, theirs], { table: 4, opened: 120, key: 'b' });
  assert.deepEqual(secrets, { [tableKey(2, 105)]: 'a', [tableKey(4, 120)]: 'b' });
  // The server started again: table 2 is somebody else's now, and what we kept is of no use.
  secrets = withSecret(secrets, [{ id: 1, opened: 500 }, { id: 2, opened: 505 }], { table: 3, opened: 510, key: 'c' });
  assert.deepEqual(secrets, { [tableKey(3, 510)]: 'c' });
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

test('the tab on a plate says the one thing that matters most', () => {
  const seat = (more) => ({ seat: 1, name: 'Bob', stack: 180, bet: 0, status: 'active', ...more });
  const table = (more) => ({ stage: 'flop', you: 0, turn: 0, blinds: [1, 2], ...more });
  const line = (state, s, move) => { const said = seatLine(state, s, move); return said && [said.key, said.style, said.n, said.hand]; };

  // What they just did, with what lies in front of them this round.
  assert.deepEqual(line(table(), seat({ bet: 12 }), 'call'), ['line.call', '', 12, '']);
  assert.deepEqual(line(table(), seat({ bet: 12 }), 'bet'), ['line.bet', '', 12, '']);
  assert.deepEqual(line(table(), seat({ bet: 40 }), 'raise'), ['line.raise', '', 40, '']);
  assert.deepEqual(line(table(), seat(), 'check'), ['line.check', '', 0, '']);
  assert.deepEqual(line(table(), seat({ bet: 1 }), 'small_blind'), ['line.small_blind', '', 1, '']);
  assert.deepEqual(line(table(), seat({ bet: 2 }), 'big_blind'), ['line.big_blind', '', 2, '']);
  // A page opened in the middle of a hand has not heard the move: the bet still shows.
  assert.deepEqual(line(table(), seat({ bet: 12 }), undefined), ['line.bet', '', 12, '']);
  // Nothing yet this round: no tab.
  assert.equal(line(table(), seat(), undefined), null);

  // Their turn comes before what they did earlier; for you it is "your turn".
  assert.deepEqual(line(table({ turn: 1 }), seat({ bet: 2 }), 'big_blind'), ['line.turn', 'turn', 0, '']);
  assert.deepEqual(line(table({ turn: 1, you: 1 }), seat(), undefined), ['line.turn.you', 'turn', 0, '']);

  // All in: how much, as long as it lies there; later just that they are.
  assert.deepEqual(line(table(), seat({ stack: 0, bet: 180, status: 'allin' }), 'call'), ['status.allin', 'allin', 180, '']);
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

  // Between hands: who won what with which hand, the hands that were shown; nothing for the rest.
  const over = table({ stage: 'waiting', turn: -1, result: [{ seat: 1, name: 'Bob', amount: 96, hand: 'Flush' }] });
  assert.deepEqual(line(over, seat({ status: 'ready', hand: 'Flush' }), undefined), ['line.won', 'won', 96, 'Flush']);
  assert.deepEqual(line({ ...over, result: [{ seat: 1, name: 'Bob', amount: 96 }] }, seat({ status: 'ready' }), undefined), ['line.won', 'won', 96, '']);
  assert.deepEqual(line(over, seat({ seat: 2, status: 'ready', hand: 'Two pair' }), undefined), ['line.hand', '', 0, 'Two pair']);
  assert.deepEqual(line(over, seat({ seat: 2, status: 'busted', stack: 0, hand: 'Two pair' }), undefined), ['status.busted', 'quiet', 0, '']);
  assert.equal(line(over, seat({ seat: 2, status: 'ready', stack: 25 }), undefined), null);
});

test('every line a plate can show has its words in both languages', () => {
  const statuses = ['active', 'allin', 'folded', 'sitting_out', 'ready', 'idle', 'disconnected', 'busted', 'left'];
  const moves = [undefined, 'small_blind', 'big_blind', 'fold', 'check', 'call', 'bet', 'raise'];
  for (const status of statuses) for (const move of moves) for (const bet of [0, 7]) for (const stage of ['waiting', 'turn']) for (const turn of [0, 1])
    for (const hand of ['', 'Flush']) for (const result of [undefined, [{ seat: 0, amount: 5 }], [{ seat: 0, amount: 5, hand: 'Flush' }]]) for (const reconnect_in of [undefined, 9]) for (const in_hand of ['disconnected', 'left'].includes(status) ? [undefined, true] : [undefined]) {
      const said = seatLine({ stage, turn, you: 0, blinds: [1, 2], result }, { seat: 0, name: 'Ann', stack: 9, bet, status, hand, reconnect_in, in_hand }, move);
      if (!said) continue;
      const { key } = said;
      for (const lang of ['en', 'zh']) assert.ok(translate(lang, key, { n: 5, hand: 'x' }) !== key && !/\{/.test(translate(lang, key, { n: 5, hand: 'x' })), `${lang} ${key}`);
    }
  assert.ok(isOut({ status: 'folded' }) && isOut({ status: 'busted' }) && !isOut({ status: 'active' }) && !isOut({ status: 'allin' }) && !isOut({ status: 'ready' }));
  assert.ok(isOut({ status: 'disconnected' }) && !isOut({ status: 'disconnected', in_hand: true }) && !isOut({ status: 'left', in_hand: true }));
});

test('raise sizes follow the pot and stay inside what the server allows', () => {
  const you = 0, seats = [{ status: 'active', stack: 190 }, { status: 'active', stack: 80 }];
  // 20 in the pot, nobody has bet: half pot is 10, pot is 20.
  let state = { you, seats, pot: 20, current_bet: 0, actions: { check: true, call: 0, raise: { min: 2, max: 190 } } };
  assert.deepEqual(raiseSizes(state), { min: 2, max: 190, half: 10, pot: 20 });
  // Facing a bet of 10 into 20 (pot is now 30): a pot-sized raise calls 10 and adds 40.
  state = { you, seats, pot: 30, current_bet: 10, actions: { check: false, call: 10, raise: { min: 20, max: 190 } } };
  assert.deepEqual(raiseSizes(state), { min: 20, max: 190, half: 30, pot: 50 });
  // A short stack: everything is capped at all-in.
  state = { you, seats, pot: 100, current_bet: 0, actions: { check: true, call: 0, raise: { min: 2, max: 30 } } };
  assert.deepEqual(raiseSizes(state), { min: 2, max: 30, half: 30, pot: 30 });
  assert.equal(raiseSizes({ you, seats, pot: 100, current_bet: 50, actions: { call: 50, raise: null } }), null);
  assert.equal(raiseSizes({ pot: 100 }), null);

  const range = { min: 4, max: 60 };
  assert.equal(clampRaise('12', range), 12);
  assert.equal(clampRaise(1, range), 4);
  assert.equal(clampRaise(999, range), 60);
  assert.equal(clampRaise('abc', range), 4);
  assert.equal(clampRaise(12.6, range), 13);
});

test('nobody is asked for a raise that no one could answer', () => {
  const against = (...others) => raiseSizes({ you: 1, pot: 90, current_bet: 60, actions: { check: false, call: 50, raise: { min: 110, max: 180 } },
                                              seats: [others[0], { status: 'active', stack: 170 }, ...others.slice(1)] });
  assert.equal(against({ status: 'allin', stack: 0 }), null);
  assert.equal(against({ status: 'allin', stack: 0 }, { status: 'folded', stack: 300 }, { status: 'busted', stack: 0 }), null);
  assert.ok(against({ status: 'allin', stack: 0 }, { status: 'active', stack: 20 }));
  assert.ok(against({ status: 'disconnected', stack: 40, in_hand: true }));       // may be back in a moment
  assert.equal(against({ status: 'disconnected', stack: 40 }), null);             // folded already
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
  const seats = [{ status: 'active', stack: 190 }, { status: 'active', stack: 80 }, { status: 'allin', stack: 0 }];
  const state = { hand: 3, stage: 'flop', you: 0, seats, current_bet: 10, actions: { call: 10, raise: { min: 20, max: 190 } } };
  const key = decisionKey(state);
  assert.equal(decisionKey({ ...state, pot: 99 }), key);          // someone else's news
  assert.equal(decisionKey({ ...state, seats: [...seats, { status: 'sitting_out', stack: 200 }] }), key);
  assert.notEqual(decisionKey({ ...state, seats: [seats[0], { status: 'folded', stack: 80 }, seats[2]] }), key);   // no use raising now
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
  assert.equal(money(1250), '$1,250');
  assert.equal(signedMoney(40), '+$40');
  assert.equal(signedMoney(-1500), '−$1,500');
  assert.equal(signedMoney(0), '$0');
  assert.equal(tableNumber(1), '#01');
  assert.equal(tableNumber(127), '#127');
  // A chat message's time, on this device's clock; an older server sends none.
  const evening = new Date(2026, 11, 26, 21, 5, 42);
  assert.equal(timeOfDay(Math.floor(evening / 1000)), '21:05');
  assert.equal(timeOfDay(undefined), '');
});

test('a name always has the same portrait, and a bot is a robot', () => {
  const names = ['Bryan', '小红', '阿强', 'Ann', 'Bob', 'Cid', 'Dora', 'Eve', '周五晚上的德州之王', '😀', 'Player 1', 'Player 2'];
  for (const name of names) assert.deepEqual(portrait({ name }), portrait({ name }));
  assert.equal(new Set(names.map((name) => portrait({ name }).markup)).size, names.length);
  assert.notEqual(portrait({ name: 'RL 1', bot: true }).id, portrait({ name: 'RL 1' }).id);
  assert.notEqual(portrait({ name: 'RL 1', bot: true }).markup, portrait({ name: 'RL 2', bot: true }).markup);
  assert.ok(seedOf('') >= 0 && seedOf('') < 2 ** 32);
  // All kinds of heads do turn up.
  const many = new Set([...Array(300).keys()].map((i) => portrait({ name: 'Guest ' + i }).markup.replace(/face-\w+/g, '')));
  assert.ok(many.size > 280);
});

test('a chosen portrait is the same whatever the name, and no two are alike', () => {
  const chosen = Array.from({ length: FACES }, (_, i) => portrait({ name: 'Ann', face: i + 1 }));
  assert.equal(FACES, 24);     // four rows of six; the server takes numbers up to 99
  chosen.forEach((face, i) => assert.deepEqual(portrait({ name: '小红', face: i + 1 }), face));
  assert.equal(new Set(chosen.map(({ id, markup }) => markup.replaceAll(id, ''))).size, FACES);
  // A number this page does not know, or none: the name decides. A bot stays a robot.
  for (const face of [0, -1, FACES + 1, 1.5, NaN, null, undefined]) assert.equal(portrait({ name: 'Ann', face }).id, portrait({ name: 'Ann' }).id);
  assert.deepEqual(portrait({ name: 'RL 1', bot: true, face: 3 }), portrait({ name: 'RL 1', bot: true }));
});

test('a portrait is whole, and holds nothing of the name', () => {
  const evil = '"><script>alert(1)</script>';
  const asked = [evil, '', ...Array.from({ length: 200 }, (_, i) => 'N' + i)].flatMap((name) => [{ name }, { name, bot: true }]);
  for (let face = 1; face <= FACES; face++) asked.push({ name: evil, face });
  for (const who of asked) {
    const { id, markup } = portrait(who), name = JSON.stringify(who);
    assert.match(id, /^face-[bcp][0-9a-z]+$/);
    assert.ok(markup.startsWith(`<symbol id="${id}" `) && markup.endsWith('</symbol>'));
    assert.ok(!/script|alert|undefined|NaN|null|="[GL]"/.test(markup), name);
    // Everything it refers to is in it, under an id of its own.
    const ids = [...markup.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    for (const own of ids) assert.ok(own.startsWith(id));
    for (const [, used] of markup.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(used), used);
    // As many tags closed as opened.
    const open = (markup.match(/<[a-zA-Z][^>]*[^/]>/g) || []).length, closed = (markup.match(/<\//g) || []).length;
    assert.equal(open, closed);
  }
});

test('the page asks only for words, pictures and places that exist', () => {
  const file = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  const code = file('app.js'), page = file('index.html'), known = new Set(allKeys('en'));
  const asked = [...code.matchAll(/\bt\('([a-z_.]+)'/g)].map((m) => m[1]).filter((key) => !key.endsWith('.') && !key.endsWith('_'));
  assert.ok(asked.length > 100);
  for (const key of asked) assert.ok(known.has(key), `the words "${key}"`);
  const has = (id) => page.includes(`id="${id}"`);
  for (const [, id] of code.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(has(id) || code.includes(`id: '${id}'`), `the element "${id}"`);
  for (const [, id] of (code + page).matchAll(/(?:pic\('|href="#)(i-[\w-]+)/g)) assert.ok(has(id), `the picture "${id}"`);
  // Two things kept under one name in the page's state would overwrite each other.
  const state = code.slice(code.indexOf('const S = {'), code.indexOf('\n};', code.indexOf('const S = {')));
  const kept = [...state.matchAll(/^  (\w+):/gm)].map((m) => m[1]);
  assert.ok(kept.length > 30);
  assert.deepEqual(kept.filter((name, i) => kept.indexOf(name) !== i), []);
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
  assert.equal(text('en', raise), 'Bob raises to $20');
  assert.equal(text('zh', raise), 'Bob 加注到 $20');
  assert.equal(text('zh', { ...raise, allin: true }), 'Bob 加注到 $20（全下）');
  assert.equal(text('en', { kind: 'call', name: 'Al', amount: 8, allin: true }), 'Al calls $8 and is all-in');
  assert.equal(text('zh', { kind: 'flop', cards: ['Qh', '8h', '4s'] }), '翻牌：[Qh 8h 4s]');
  assert.equal(text('en', { kind: 'show', name: 'Al', cards: ['As', 'Ad'], hand: 'One pair' }), 'Al shows [As Ad] — One pair');
  assert.equal(text('zh', { kind: 'show', name: 'Al', cards: ['As', 'Ad'], hand: 'One pair' }), 'Al 亮牌 [As Ad]，一对');
  assert.equal(text('zh', { kind: 'win', name: 'Al', amount: 40, hand: 'Full house' }), 'Al 赢得 $40（葫芦）');
  assert.equal(text('zh', { kind: 'win', name: 'Al', amount: 3, hand: '' }), 'Al 赢得 $3');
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
  assert.equal(text('en', { kind: 'new_game', name: 'Al', amount: 200 }), 'Al started a new game: everyone has $200');
  assert.equal(text('zh', { kind: 'hand_cancelled', hand: 4 }), '第 4 手作废，下注已退回');
  assert.equal(text('zh', { kind: 'uncalled', name: 'Al', amount: 58 }), '没人跟注的 $58 退回给 Al');
  assert.equal(text('en', { kind: 'uncalled', name: 'Al', amount: 58 }), 'Uncalled bet of $58 returned to Al');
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
  assert.equal(errorText('zh', { code: 'too_many_tables', message: 'x' }), '你开的桌已经够多了。在列表里删掉一张自己开的，或者等一等：没有人的桌过一会儿会自动关掉。');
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
  assert.equal(errorText('zh', { code: 'not_yours', message: 'x' }), '只有开这张桌的人才能删除它。');
  assert.match(translate('zh', 'confirm.delete.many', { name: '周五', n: 3 }), /^删除“周五”？现在有 3 个人/);
  assert.match(translate('en', 'confirm.delete.one', { name: 'Friday', n: 1 }), /^Close “Friday”\? 1 person is at it/);
});

test('the host, coming back and buying in again are worded', () => {
  assert.equal(eventKey({ kind: 'kicked', name: 'Bob' }), 'event.kicked');
  assert.equal(eventKey({ kind: 'kicked', name: 'Bob', by: 'Ann' }), 'event.kicked.by');
  assert.deepEqual(eventPieces('en', { kind: 'unkicked', name: 'Bob', by: 'Ann' }), ['Bob may sit down here again, says Ann']);
  assert.equal(eventKey({ kind: 'returned', name: 'Bob', amount: 50, next_hand: true }), 'event.returned.next');
  assert.deepEqual(eventPieces('zh', { kind: 'returned', name: 'Bob', amount: 50, next_hand: false }),
                   ['Bob 回来了，带着 $50']);
  assert.deepEqual(eventPieces('en', { kind: 'rebuy', name: 'Bob', amount: 200 }), ['Bob buys in again for $200']);
  assert.deepEqual(eventPieces('zh', { kind: 'host', name: 'Ann' }), ['Ann 现在是房主：负责发牌和管理机器人']);
  assert.equal(errorText('zh', { code: 'not_host', message: 'only the host (Ann) can deal' }), '只有房主可以这样做。');
});

test('a dead connection is noticed by asking the server', () => {
  const at = (now, more) => connectionCheck({ now, open: true, started: 0, heard: 0, asked: 0, ...more });
  assert.equal(at(99000, { heard: 90000 }), 'ok');                        // heard from it lately
  assert.equal(at(100000, { heard: 90000 }), 'ask');                      // quiet for 10 s
  assert.equal(at(104000, { heard: 90000, asked: 100000 }), 'ok');        // give it a moment
  assert.equal(at(105000, { heard: 90000, asked: 100000 }), 'lost');      // no answer in 5 s
  assert.equal(at(105000, { heard: 100100, asked: 100000 }), 'ok');       // it answered
  assert.equal(at(9000, { open: false }), 'ok');                          // still connecting
  assert.equal(at(10000, { open: false }), 'lost');
  // Something was pressed, and nothing has come of it.
  assert.equal(at(96400, { heard: 90000, sent: 95000 }), 'ok');
  assert.equal(at(96500, { heard: 90000, sent: 95000 }), 'ask');
  assert.equal(at(96500, { heard: 95200, sent: 95000 }), 'ok');
  // Back from a locked screen: whoever looks at the page now is waiting.
  assert.equal(at(96900, { heard: 90000, asked: 95000, back: true }), 'ok');
  assert.equal(at(97000, { heard: 90000, asked: 95000, back: true }), 'lost');
  assert.equal(at(2000, { open: false, back: true }), 'lost');
});

test('after an interruption the page tries again at once, then less and less often', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 50].map(retryAfter), [0, 1000, 2000, 3000, 5000, 5000, 5000]);
});

test('what was said as the connection broke off is found again', () => {
  const said = (name, text, at) => ({ name, text, at });
  const before = [said('Ann', 'hi', 10), said('Bob', 'hi', 11)];
  assert.deepEqual(neverArrived(['well'], before, before, 'Ann'), ['well']);
  assert.deepEqual(neverArrived(['well'], before, [...before, said('Ann', 'well', 20)], 'Ann'), []);
  assert.deepEqual(neverArrived(['well'], before, [...before, said('Bob', 'well', 20)], 'Ann'), ['well']);
  // The same words as before count once more.
  assert.deepEqual(neverArrived(['hi'], before, before, 'Ann'), ['hi']);
  assert.deepEqual(neverArrived(['hi'], before, [...before, said('Ann', 'hi', 20)], 'Ann'), []);
  // The table does not keep every line: older ones do not count on either side.
  assert.deepEqual(neverArrived(['hi'], before, [said('Bob', 'hi', 11), said('Ann', 'hi', 20)], 'Ann'), []);
  assert.deepEqual(neverArrived(['hi'], [], [], 'Ann'), ['hi']);
  assert.deepEqual(neverArrived([], before, [], 'Ann'), []);
});
