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

// Where a seat sits around the table, in percent of the width and height of
// the ring the seats stand on. The viewer is at the bottom centre; the next seat to act is on
// their left, so play goes clockwise as at a real table. `reach` is how far
// from the centre (1 = on the seats' ring). `shape`, when given, is the
// ring's height over its width: on a phone's narrow oval equal angles crowd
// the seats at its two ends, so then they are spaced equally along the edge.
export function seatPosition(seat, you, count, reach = 1, shape = null) {
  const n = Math.max(1, count);
  const steps = (((seat - Math.max(0, you)) % n) + n) % n;
  const angle = shape > 0 && n > 1 ? alongEdge(steps / n, shape)
                                   : Math.PI / 2 + (steps * 2 * Math.PI) / n;
  return {
    x: 50 + 50 * reach * Math.cos(angle),
    y: 50 + 50 * reach * Math.sin(angle),
  };
}

// The angle on an oval (width 1, height `tall`) that lies `share` of the way
// round its edge, starting at the bottom and going the way the seats go.
function alongEdge(share, tall) {
  const STEPS = 720;
  const at = (angle) => ({ x: Math.cos(angle), y: tall * Math.sin(angle) });
  const lengths = [0];
  let before = at(Math.PI / 2);
  for (let i = 1; i <= STEPS; i++) {
    const now = at(Math.PI / 2 + (i * 2 * Math.PI) / STEPS);
    lengths.push(lengths[i - 1] + Math.hypot(now.x - before.x, now.y - before.y));
    before = now;
  }
  const goal = share * lengths[STEPS];
  let i = 1;
  while (i < STEPS && lengths[i] < goal) i++;
  const piece = lengths[i] - lengths[i - 1];
  const part = piece > 0 ? (goal - lengths[i - 1]) / piece : 0;
  return Math.PI / 2 + ((i - 1 + part) * 2 * Math.PI) / STEPS;
}

// Where a seat's bet lies on the felt: just outside the seat's box, on the
// line from the seat to the middle of the table. All in pixels.
//   seat, middle   centres: { x, y }
//   box            the seat's size: { width, height }
//   gap            from the box's edge to the centre of the chips
export function chipPlace(seat, middle, box, gap) {
  let dx = middle.x - seat.x, dy = middle.y - seat.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return { x: seat.x, y: seat.y };
  dx /= length;
  dy /= length;
  // How far along that line the box's edge is: whichever side it leaves by.
  const toSide = Math.abs(dx) > 1e-6 ? box.width / 2 / Math.abs(dx) : Infinity;
  const toTopOrBottom = Math.abs(dy) > 1e-6 ? box.height / 2 / Math.abs(dy) : Infinity;
  const out = Math.min(toSide, toTopOrBottom, length) + gap;
  return { x: seat.x + dx * out, y: seat.y + dy * out };
}

// Chips that would lie on the cards in the middle go beside them instead: the
// nearest way out that does not end on their player's plate.
//   chips, board, plate    middles and sizes: { x, y, width, height }
//   gap                    the room to leave between the chips and the board
export function besideBoard(chips, board, plate, gap) {
  const touch = (at, box, room) => Math.abs(at.x - box.x) < (chips.width + box.width) / 2 + room - 0.01
                                && Math.abs(at.y - box.y) < (chips.height + box.height) / 2 + room - 0.01;
  if (!touch(chips, board, gap)) return { x: chips.x, y: chips.y };
  const across = (chips.width + board.width) / 2 + gap, up = (chips.height + board.height) / 2 + gap;
  const far = (at) => Math.abs(at.x - chips.x) + Math.abs(at.y - chips.y);
  const ways = [
    { x: chips.x, y: board.y + (chips.y <= board.y ? -up : up) },
    { x: board.x + (chips.x <= board.x ? -across : across), y: chips.y },
  ].sort((a, b) => far(a) - far(b));
  return ways.find((at) => !touch(at, plate, 0)) || ways[0];
}

// The raise sizes offered on the viewer's turn, as "raise to" totals for this
// round. Null when raising is not allowed.
//   half: call, then add half of what the pot is after calling
//   pot:  call, then add all of it
export function raiseSizes(state) {
  const range = state && state.actions && state.actions.raise;
  if (!range) return null;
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

// The line under a player's name, as on a televised table: what they just did,
// what keeps them out, what they won, or else how many big blinds they have.
//   key     the words, for i18n.js; `n` and `hand` go into them
//   style   how it looks: turn, allin, won, away, quiet or ''
// The amount of a move is what now lies in front of the player this round, so
// it is right for a call too (whose event only says what was added).
export function seatLine(state, seat, move) {
  const live = state.stage !== 'waiting';
  const line = (key, style = '', n = 0, hand = '') => ({ key, style, n, hand });
  if (live && seat.reconnect_in != null) return line('status.away', 'away', seat.reconnect_in);
  // Everyone is all-in and the hands lie open: what each one makes so far.
  if (live && seat.hand) return line('line.hand', seat.stack === 0 ? 'allin' : '', 0, seat.hand);
  if (live && seat.in_hand) return line('status.' + seat.status, 'away');   // gone, their cards still in play
  if (seat.status === 'allin') return seat.bet > 0 ? line('action.allin', 'allin', seat.bet) : line('status.allin', 'allin');
  const won = live ? null : (state.result || []).find((r) => r.seat === seat.seat);
  if (won) return won.hand ? line('line.won.hand', 'won', won.amount, won.hand) : line('line.won', 'won', won.amount);
  if (isOut(seat)) return line('status.' + seat.status, 'quiet');
  if (live && state.turn === seat.seat) return line(seat.seat === state.you ? 'line.turn.you' : 'line.turn', 'turn');
  if (seat.hand) return line('line.hand', '', 0, seat.hand);
  if (live && (move === 'small_blind' || move === 'big_blind')) return line('line.' + move, '', seat.bet);
  if (live && move === 'check') return line('action.check');
  if (live && seat.bet > 0) return line(move === 'call' || move === 'raise' ? 'action.' + move : 'action.bet', '', seat.bet);
  return line('line.blinds', 'quiet', bigBlinds(seat.stack, state.blinds[1]));
}

// Not playing this hand, or no longer. (`in_hand`: they are gone, but their
// cards are still in play.)
export function isOut(seat) {
  return !seat.in_hand && ['folded', 'sitting_out', 'idle', 'disconnected', 'busted', 'left'].includes(seat.status);
}

// A stack in big blinds: whole ones, or one decimal when there are few left.
export function bigBlinds(stack, blind) {
  const n = stack / Math.max(1, blind);
  return n < 10 ? Math.round(n * 10) / 10 : Math.round(n);
}

// How much the players' plates must shrink so that no two of them touch: 1
// when they fit as they are, and never less than `least`.
//   plates  centres and sizes in pixels: { x, y, width, height }
//   gap     the room to leave between two of them
export function plateFit(plates, gap, least) {
  let fit = 1;
  plates.forEach((a, i) => {
    for (const b of plates.slice(0, i)) {
      // Side by side or one above the other: either will do.
      const across = (Math.abs(a.x - b.x) - gap) / ((a.width + b.width) / 2);
      const down = (Math.abs(a.y - b.y) - gap) / ((a.height + b.height) / 2);
      fit = Math.min(fit, Math.max(across, down));
    }
  });
  return Math.max(least, fit);
}

// On a low, narrow table the plates at the sides would lie over the cards in
// the middle. Then all of those that reach in that far move out, so that they
// still stand in line, but not past the table's edges. Their new middles.
//   plates, board   middles and sizes in pixels: { x, y, width, height }
//   gap             the room to leave between a plate and the board
//   left, right     the edges
export function clearOfBoard(plates, board, gap, left, right) {
  const room = (plate) => (plate.width + board.width) / 2 + gap;
  const reachesIn = (plate) => Math.abs(plate.x - board.x) > board.width / 2 && Math.abs(plate.x - board.x) < room(plate);
  const level = (plate) => Math.abs(plate.y - board.y) < (plate.height + board.height) / 2 + gap;
  if (!plates.some((plate) => reachesIn(plate) && level(plate))) return plates.map((plate) => plate.x);
  return plates.map((plate) => !reachesIn(plate) ? plate.x
    : plate.x < board.x ? Math.max(left + plate.width / 2, board.x - room(plate))
    : Math.min(right - plate.width / 2, board.x + room(plate)));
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
// it did not: connect again. Times in ms; `asked` is when we last asked.
export function connectionCheck({ now, open, started, heard, asked }) {
  if (!open) return now - started >= 10000 ? 'lost' : 'ok';
  if (asked > heard) return now - asked >= 5000 ? 'lost' : 'ok';
  return now - heard >= 15000 ? 'ask' : 'ok';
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
  const raise = state.actions.raise;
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

// "0:07", "4:59"
export function formatSeconds(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
