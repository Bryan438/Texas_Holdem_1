// The parts of the web client that only compute: no page, no network, so they
// can be tested with `node --test web/tests`.

export const SUITS = { s: '♠', h: '♥', d: '♦', c: '♣' };

// "Td" -> { rank: "10", suit: "♦", red: true }; null for anything else.
export function cardParts(code) {
  if (typeof code !== 'string' || code.length !== 2) return null;
  const rank = code[0], suit = code[1];
  if (!SUITS[suit] || !'23456789TJQKA'.includes(rank)) return null;
  return { rank: rank === 'T' ? '10' : rank, suit: SUITS[suit], red: suit === 'h' || suit === 'd' };
}

// Where the players sit. You are in the middle of the lower edge; the others
// follow clockwise, the next to act on your left, as at a real table. A place is
// an edge of the table and how far along it the plate lies, in percent from the
// top or from the left; style.css puts the plate, the cards and the chips there.
// Written down for the left half, from you on: along the lower edge, up the left
// side, along the top (both halves). The right side is its mirror image.
const WIDE = {
  2: [[], [], [50]],
  3: [[], [], [27, 73]],
  4: [[], [31], [50]],
  5: [[], [81], [27, 73]],
  6: [[], [81, 31], [50]],
  7: [[], [81, 31], [27, 73]],
  8: [[], [81, 31], [20, 50, 80]],
  9: [[20], [66, 27], [27, 73]],
  10: [[20], [66, 27], [20, 50, 80]],
  11: [[20], [73, 48, 22], [27, 73]],
  12: [[20], [73, 48, 22], [20, 50, 80]],
};
// On a phone: a column on each side, and one player across the table when the
// others do not come out even.
const COLUMN = [[], [36], [67, 26], [79, 48, 17], [86, 62, 38, 14], [88, 69, 50, 31, 12]];

export function seatPlaces(you, count, narrow = false) {
  const n = Math.max(1, count), others = n - 1;
  const [low, side, top] = n === 1 ? [[], [], []] : !narrow ? WIDE[Math.min(12, n)]
                         : [[], COLUMN[Math.min(5, others >> 1)], others % 2 ? [50] : []];
  // The chips a player bets lie beyond their cards, towards the middle. Level
  // with the board there is no room for them: they lie under the cards.
  const at = (edge, share) => ({ side: edge, at: share,
    chips: edge === 'left' || edge === 'right' ? (Math.abs(share - 50) < 9 ? 'under' : '') : share > 50 ? 'before' : '' });
  const round = [
    at('bottom', 50),
    ...low.map((x) => at('bottom', x)), ...side.map((y) => at('left', y)), ...top.map((x) => at('top', x)),
    ...side.map((y) => at('right', y)).reverse(), ...low.map((x) => at('bottom', 100 - x)).reverse(),
  ];
  return [...Array(n).keys()].map((seat) => round[(((seat - Math.max(0, you)) % n) + n) % n % round.length]);
}

// Is anybody left who could answer a raise? Not when all the others still in the
// hand are all-in: what goes beyond their chips would only come back.
function someoneCanAnswer(state) {
  return (state.seats || []).some((seat, i) => i !== state.you && seat.stack > 0 &&
                                               (seat.status === 'active' || Boolean(seat.in_hand)));
}

// The raise sizes offered on the viewer's turn, as "raise to" totals for this
// round. Null when raising is not allowed, or pointless.
//   half: call, then add half of what the pot is after calling
//   pot:  call, then add all of it
export function raiseSizes(state) {
  const range = state && state.actions && state.actions.raise;
  if (!range || !someoneCanAnswer(state)) return null;
  const clamp = (to) => Math.max(range.min, Math.min(range.max, Math.round(to)));
  const afterCall = state.pot + (state.actions.call || 0);
  return {
    min: range.min,
    max: range.max,
    half: clamp(state.current_bet + afterCall / 2),
    pot: clamp(state.current_bet + afterCall),
  };
}

// What the viewer still has to put in to stay in the hand: the bet to match
// less what already lies in front of them, or all they have left when that is
// less. Also known before it is their turn. 0 when there is nothing to call.
export function toCall(state) {
  const me = state && state.seats ? state.seats[state.you] : null;
  if (!me || state.stage === 'waiting' || me.status !== 'active') return 0;
  if (state.actions) return state.actions.call || 0;
  return Math.max(0, Math.min((state.current_bet || 0) - (me.bet || 0), me.stack));
}

// What each player last did in the betting round now running, from the event
// log: a Map of name -> kind. New cards, or the end of the hand, wipe it.
const ROUND_ENDS = ['hand_start', 'flop', 'turn', 'river', 'hand_over', 'hand_cancelled', 'new_game'];
const MOVES = ['small_blind', 'big_blind', 'fold', 'check', 'call', 'bet', 'raise'];
export function lastMoves(events) {
  const moves = new Map();
  for (let i = events.length - 1; i >= 0 && !ROUND_ENDS.includes(events[i].kind); i--) {
    const { kind, name } = events[i];
    if (MOVES.includes(kind) && !moves.has(name)) moves.set(name, kind);
  }
  return moves;
}

// The few words on a player's plate: what they just did, what keeps them out,
// what they won. Null when there is nothing to say.
//   key     the words, for i18n.js; `hand` goes into them
//   style   how it looks: turn, allin, won, away, quiet or ''
//   n       the amount that goes with it, if any
// The amount of a move is what now lies in front of the player this round, so
// it is right for a call too (whose event only says what was added).
export function seatLine(state, seat, move) {
  const live = state.stage !== 'waiting';
  const line = (key, style = '', n = 0, hand = '') => ({ key, style, n, hand });
  if (live && seat.reconnect_in != null) return line('status.away', 'away', seat.reconnect_in);
  // Everyone is all-in and the hands lie open: what each one makes so far.
  if (live && seat.hand) return line('line.hand', seat.stack === 0 ? 'allin' : '', 0, seat.hand);
  if (live && seat.in_hand) return line('status.' + seat.status, 'away');   // gone, their cards still in play
  if (seat.status === 'allin') return line('status.allin', 'allin', seat.bet);
  const won = live ? null : (state.result || []).find((r) => r.seat === seat.seat);
  if (won) return line('line.won', 'won', won.amount, won.hand || '');
  if (isOut(seat)) return line('status.' + seat.status, 'quiet');
  if (live && state.turn === seat.seat) return line(seat.seat === state.you ? 'line.turn.you' : 'line.turn', 'turn');
  if (seat.hand) return line('line.hand', '', 0, seat.hand);
  if (live && (move === 'small_blind' || move === 'big_blind')) return line('line.' + move, '', seat.bet);
  if (live && move === 'check') return line('line.check');
  if (live && seat.bet > 0) return line('line.' + (move === 'call' || move === 'raise' ? move : 'bet'), '', seat.bet);
  return null;
}

// Not playing this hand, or no longer. (`in_hand`: they are gone, but their
// cards are still in play.)
export function isOut(seat) {
  return !seat.in_hand && ['folded', 'sitting_out', 'idle', 'disconnected', 'busted', 'left'].includes(seat.status);
}

// What getting up from the table now does to your cards: 'fold' while there is
// something left to decide; 'stay' when there is not (you are all-in, or the
// rest of the board is being dealt out) and they are played to the end; null
// when you have none in play. The chips are kept in any case.
export function cardsOnLeaving(state) {
  const me = state && state.seats[state.you];
  if (!me || state.stage === 'waiting' || !['active', 'allin'].includes(me.status)) return null;
  return me.status === 'allin' || state.turn < 0 ? 'stay' : 'fold';
}

// The numbers of the tables count from the start again whenever the server does.
// Only together with the time it was opened does one stand for a certain table.
export const tableKey = (id, opened) => id + '@' + opened;

// The secrets that close the tables opened from this browser, by tableKey, with
// that of a new one (`made`, as the server sent it). Those of tables that are
// not on the list any more go.
export function withSecret(secrets, tables, made) {
  const kept = {};
  for (const tb of tables) {
    const key = tableKey(tb.id, tb.opened);
    if (secrets[key]) kept[key] = secrets[key];
  }
  return { ...kept, [tableKey(made.table, made.opened)]: made.key };
}

// A table named after a player, whose name is cut short where the whole would
// be longer than a table's name may be.
//   words   the table's name for a player's name
export function namedAfter(name, words, most) {
  if (words(name).length <= most) return words(name);
  const letters = [...name];
  while (letters.length > 1 && words(letters.join('') + '…').length > most) letters.pop();
  return words(letters.join('').trimEnd() + '…');
}

// Should the screen stay on by itself? A phone that locks cuts the connection.
// So yes while a hand is going on at your table and for a few minutes after;
// no once you are sitting out or the game is over.
//   played   when a hand was last seen going on, or the page last touched (ms)
export function screenStaysOn(state, now, played) {
  const me = state && state.seats ? state.seats[state.you] : null;
  return Boolean(me) && !me.idle && !state.game_over && now - played < 5 * 60 * 1000;
}

// Is the connection still alive? A phone that went from Wi-Fi to 4G can hold a
// dead one without being told. 'ask' = have the server say something, 'lost' =
// it did not: connect again. Times in ms:
//   asked   when we last asked
//   sent    when something else was last sent, which should bring an answer
//   back    the page has just come back into view, or the network has changed:
//           most likely it is dead, and the player is waiting
export function connectionCheck({ now, open, started, heard, asked, sent = 0, back = false }) {
  if (!open) return now - started >= (back ? 2000 : 10000) ? 'lost' : 'ok';
  if (asked > heard) return now - asked >= (back ? 2000 : 5000) ? 'lost' : 'ok';
  return now - heard >= 10000 || (sent > heard && now - sent >= 1500) ? 'ask' : 'ok';
}

// How long to wait before the next try to connect (ms), after so many that came
// to nothing. The first one goes at once: most interruptions are over by then.
export const retryAfter = (tries) => [0, 1000, 2000, 3000][tries] ?? 5000;

// Which of the messages we sent never reached the table?
//   sent          what we sent and have not seen since, oldest first
//   before, now   the chat as we had it, and as the table has it (of late: it
//                 keeps only so many lines)
export function neverArrived(sent, before, now, name) {
  const since = now.length > 0 ? now[0].at : 0;
  const times = (chat, text) => chat.filter((m) => m.name === name && m.text === text && !(m.at < since)).length;
  return sent.filter((text) => times(now, text) <= times(before, text));
}

export function clampRaise(value, range) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return range.min;
  return Math.max(range.min, Math.min(range.max, n));
}

// Changes whenever the viewer faces a new decision, so the raise slider is
// reset then and left alone otherwise.
export function decisionKey(state) {
  if (!state || !state.actions) return '';
  const raise = raiseSizes(state);
  return [state.hand, state.stage, state.current_bet, state.actions.call,
          raise ? raise.min : '-', raise ? raise.max : '-'].join('|');
}

// A finished hand's action (from "hand_summary") in the shape of the live
// "event" messages, so both are worded by the same code.
export function actionAsEvent(action) {
  const raised = action.action === 'bet' || action.action === 'raise';
  const event = { kind: action.action, name: action.name, amount: raised ? action.to : action.amount,
                  allin: Boolean(action.allin) };
  if (action.reason) event.reason = action.reason;
  return event;
}

export const STREETS = ['preflop', 'flop', 'turn', 'river'];

// The summary's actions grouped by street, blinds included, empty streets left out.
export function actionsByStreet(summary) {
  const groups = STREETS.map((street) => ({ street, actions: [] }));
  for (const action of (summary && summary.actions) || []) {
    const group = groups.find((g) => g.street === action.street);
    if (group) group.actions.push(action);
  }
  return groups.filter((g) => g.actions.length > 0);
}

// The board as it stood on a street: 0, 3, 4 or 5 cards.
export function boardOn(street, board) {
  const count = { preflop: 0, flop: 3, turn: 4, river: 5 }[street] || 0;
  return (board || []).slice(0, count);
}

export function formatChips(n) {
  return Number(n).toLocaleString('en-US');
}

// "$1,250"
export function money(n) {
  return '$' + formatChips(n);
}

// What was won or lost: "+$40", "−$15", "$0"
export function signedMoney(n) {
  return (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));
}

// "#01": the number of a table, as it stands in the bar and in the lobby
export function tableNumber(id) {
  return '#' + String(id).padStart(2, '0');
}

// "0:07", "4:59"
export function formatSeconds(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// "21:42", on this device's clock. `at` is in seconds since 1970, as the server sends it.
export function timeOfDay(at) {
  if (!Number.isFinite(at)) return '';
  const when = new Date(at * 1000);
  return String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0');
}
