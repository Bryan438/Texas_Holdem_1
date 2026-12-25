// The web client: a page that sits at the table like any other player.
// It talks to thserver over a WebSocket with the same JSON messages the
// terminal client sends as lines (see the README's Protocol section), and
// draws whatever the last "state" message says.

import { cardParts, seatPosition, chipPlace, raiseSizes, clampRaise, decisionKey, actionAsEvent, actionsByStreet,
         boardOn, formatChips, formatSeconds, toCall, connectionCheck, lastMoves, seatLine, isOut, plateFit, besideBoard,
         clearOfBoard, namedAfter, screenStaysOn } from './logic.js';
import { translate, hasString, handName, eventPieces, errorText } from './i18n.js';

const $ = (id) => document.getElementById(id);

// Browser storage may be switched off; the game works without it.
function remembered(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}
function remember(storage, key, value) {
  try { storage.setItem(key, value); } catch { /* play on without it */ }
}

// The log and the last hand survive a reload of the tab, like the seat does.
function recalled(key, fallback) {
  try { return JSON.parse(remembered(sessionStorage, key)) || fallback; } catch { return fallback; }
}

const S = {
  lang: remembered(localStorage, 'th.lang') || ((navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'),
  ws: null,
  online: false,
  started: 0,        // when we began to connect, last heard from the server,
  heard: 0,          // and last asked it for a sign of life (ms)
  asked: 0,
  wasOnline: false,
  joined: false,
  wantName: remembered(sessionStorage, 'th.name') || '',   // set: join as soon as connected
  wantTable: Number(remembered(sessionStorage, 'th.table')) || 0,   // ...at this table
  wantPassword: remembered(sessionStorage, 'th.pw') || '',
  creating: null,              // a table we asked for: sit down there once it is open
  lobby: null,                 // the last list of tables
  joinError: null,
  state: null,
  log: remembered(sessionStorage, 'th.name') ? recalled('th.log', []) : [],
  summary: remembered(sessionStorage, 'th.name') ? recalled('th.summary', null) : null,
  wasOver: false,
  raiseTo: null,
  decision: '',
  face: '',                    // which buttons are under the table, and since when (ms)
  facedAt: 0,
  answered: null,              // the state we last answered with one of them
  turnEndsAt: 0,
  nextHandAt: 0,
  voteEndsAt: 0,
  noticeTimer: 0,
  side: remembered(sessionStorage, 'th.side') === 'chat' ? 'chat' : 'log',   // what the side panel shows
  chat: [],                    // what was said at this table, oldest first
  unread: 0,                   // chat lines come in while the hand log was showing
  bubbles: new Map(),          // name -> { text, until }: what they just said, over their seat
  drawn: null,                 // the state the table was last drawn from, for motion
  dealing: null,               // { hand, at }: cards of this hand are on their way
  sheet: false,                // on a phone: the log/chat sheet is up
  shape: null,                 // on a phone: the seats' ring, height over width, when last drawn
  played: 0,                   // when a hand was last going on, or the page last touched (ms)
};

const t = (key, params) => translate(S.lang, key, params);

// A phone (or a phone on its side): the log and chat are a sheet that slides
// up when asked for, instead of a column beside the table. Same test as the CSS.
const compact = window.matchMedia('(max-width: 860px), (max-height: 500px)');
const chatInSight = () => S.side === 'chat' && (!compact.matches || S.sheet);

// Build an element. Text always goes in as text, never as HTML: names come
// from other players.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

// Replace a node's children, skipping the nulls that stand for "nothing here"
// (replaceChildren alone would print them as the word "null").
function fill(node, ...children) {
  node.replaceChildren(...children.flat().filter((child) => child != null && child !== false));
}

// The picture on a player's plate: the name's first letter, in a colour that
// stays the same for that name. A bot has a robot instead.
const FACE_COLORS = ['#b8433a', '#b8742a', '#4d8a4a', '#2f8a83', '#35799b', '#3f66b0',
                     '#6458b3', '#8d4fa8', '#b14673', '#8a6d4b'];
function faceEl(seat) {
  if (seat.bot) return el('div', { class: 'face bot', role: 'img', 'aria-label': t('bot.tag'), title: t('bot.tag') });
  const letter = ([...seat.name.trim()][0] || '?').toUpperCase();
  let hash = 0;
  for (const ch of seat.name) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return el('div', { class: 'face', 'aria-hidden': 'true',
                     style: `--face:${FACE_COLORS[hash % FACE_COLORS.length]}` }, letter);
}

// A card: face up, 'back' for face down, or 'slot' for the place of one to come.
// It is the same card everywhere; where it lies sets its size (see .card).
function cardEl(code) {
  const parts = cardParts(code);
  if (!parts) return el('div', { class: 'card ' + (code === 'back' ? 'back' : 'slot') });
  return el('div', { class: 'card' + (parts.red ? ' red' : ''), role: 'img', 'aria-label': parts.rank + parts.suit },
            el('span', { class: 'rank' }, parts.rank), el('span', { class: 'suit ' + code[1] }));
}

function inlineCards(codes) {
  return codes.map((code) => {
    const parts = cardParts(code);
    return parts ? el('span', { class: 'inline-card' + (parts.red ? ' red' : ''), role: 'img', 'aria-label': parts.rank + parts.suit },
                      parts.rank, el('span', { class: 'suit ' + code[1] })) : code;
  });
}

// An event's words, with cards drawn where the sentence names them.
function eventNodes(event) {
  return eventPieces(S.lang, event).flatMap((piece) => (typeof piece === 'string' ? [piece] : inlineCards(piece.cards)));
}

// ---------------------------------------------------------------- network

function connect() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${scheme}://${location.host}/ws`);
  S.ws = ws;
  S.started = Date.now();
  ws.onopen = () => {
    if (S.ws !== ws) return;
    S.heard = Date.now();
    S.asked = 0;
    S.online = true;
    S.wasOnline = true;
    renderConnection();
    // Back after a dropped connection (or a reload): take the seat again. Until
    // the table says welcome, an error means the seat is gone (the table
    // closed, the server restarted): back to the lobby.
    if (S.wantName && S.wantTable) {
      S.rejoining = true;
      sendJoin();
    }
  };
  ws.onmessage = (message) => {
    if (S.ws !== ws) return;   // given up on: a newer connection is in charge
    S.heard = Date.now();
    let data;
    try { data = JSON.parse(message.data); } catch { return; }
    if (data && typeof data === 'object') onMessage(data);
  };
  ws.onclose = () => lostConnection(ws);
}

function lostConnection(ws) {
  if (S.ws !== ws) return;
  S.ws = null;
  S.online = false;
  S.creating = null;           // whether that table was opened, nobody will tell us
  renderConnection();
  setTimeout(connect, 2000);   // the seat is kept: rejoining with the token takes it back
}

// The browser may take minutes to notice that a connection is dead. Ask the
// server for the list of tables when it has been quiet; no answer, no connection.
function checkConnection() {
  const ws = S.ws;
  if (!ws) return;
  const now = Date.now();
  const verdict = connectionCheck({ now, open: ws.readyState === WebSocket.OPEN,
                                    started: S.started, heard: S.heard, asked: S.asked });
  if (verdict === 'ask') {
    S.asked = now;
    send({ type: 'list_tables' });
  }
  else if (verdict === 'lost') {
    lostConnection(ws);
    ws.close();
  }
}

function send(message) {
  if (S.ws && S.ws.readyState === WebSocket.OPEN) S.ws.send(JSON.stringify(message));
}

// A seat's token is per table: the same name can sit at another table.
const tokenKey = (table, name) => `th.token.${location.host}.${table}.${name}`;

function sendJoin() {
  const message = { type: 'join', name: S.wantName, table: S.wantTable };
  const token = remembered(localStorage, tokenKey(S.wantTable, S.wantName));
  if (token) message.token = token;
  if (S.wantPassword) message.password = S.wantPassword;
  send(message);
}

// Back in the lobby: a reload must not sit down again.
function forgetTable() {
  S.wantTable = 0;
  S.wantPassword = '';
  for (const key of ['th.name', 'th.table', 'th.pw']) {
    try { sessionStorage.removeItem(key); } catch { /* nothing to forget */ }
  }
}

function onMessage(m) {
  if (m.type === 'welcome') {
    S.rejoining = false;
    S.joined = true;
    S.joinError = null;
    S.wantName = m.name;
    remember(localStorage, tokenKey(S.wantTable, m.name), m.token);
    remember(localStorage, 'th.name', m.name);
    // A reload of this tab sits down at the same table again.
    remember(sessionStorage, 'th.name', m.name);
    remember(sessionStorage, 'th.table', String(S.wantTable));
    remember(sessionStorage, 'th.pw', S.wantPassword);
    for (const id of ['create', 'password']) if ($(id).open) $(id).close();
    renderScreen();
  }
  else if (m.type === 'state') {
    S.state = m;
    S.turnEndsAt = m.turn_time_left == null ? 0 : Date.now() + m.turn_time_left * 1000;
    S.nextHandAt = m.next_hand_in == null ? 0 : Date.now() + m.next_hand_in * 1000;
    S.voteEndsAt = m.vote ? Date.now() + m.vote.seconds_left * 1000 : 0;
    const decision = decisionKey(m);
    if (decision !== S.decision) {
      S.decision = decision;
      const sizes = raiseSizes(m);
      S.raiseTo = sizes ? sizes.min : null;
    }
    renderGame();
    // The moment the game ends, show how it went.
    if (m.game_over && !S.wasOver) showStandings();
    if (!m.game_over && $('standings').open) $('standings').close();
    S.wasOver = Boolean(m.game_over);
  }
  else if (m.type === 'chat_history') {
    // Sent on every (re)join: it replaces what this page had.
    S.chat = Array.isArray(m.messages) ? m.messages : [];
    S.unread = 0;
    renderChat();
  }
  else if (m.type === 'chat') {
    S.chat.push(m);
    if (S.chat.length > 200) S.chat.splice(0, S.chat.length - 200);
    if (m.name !== myOwnName() && !chatInSight()) S.unread++;
    S.bubbles.set(m.name, { text: chatWords(m), until: Date.now() + 5000 });
    renderChat();
    popBubble(m.name);
  }
  else if (m.type === 'event') {
    S.log.push(m);
    if (S.log.length > 400) S.log.splice(0, S.log.length - 400);
    remember(sessionStorage, 'th.log', JSON.stringify(S.log));
    renderLog(m);
    if (m.kind === 'new_game') {
      // The last hand of the game before is not this game's to review.
      S.summary = null;
      remember(sessionStorage, 'th.summary', 'null');
      renderStatic();
    }
  }
  else if (m.type === 'hand_summary') {
    S.summary = m;
    remember(sessionStorage, 'th.summary', JSON.stringify(m));
    renderStatic();
  }
  else if (m.type === 'left') {
    // Up from the table (by choice, removed, or the table closed): back to
    // the lobby. The token is kept: sitting down again under this name brings
    // the chips back.
    S.joined = false;
    S.state = null;
    S.drawn = null;
    S.chat = [];
    S.unread = 0;
    S.bubbles.clear();
    closeSheet();
    S.wasOver = false;
    S.joinError = m.reason === 'replaced' ? { text: t('left.replaced') }
                : m.reason === 'closed' ? (m.by === S.wantName ? null   // we closed it ourselves
                                           : { text: m.by ? t('left.closed.by', { by: m.by }) : t('left.closed') })
                : m.reason !== 'kicked' ? null
                : { text: m.by ? t('left.kicked.by', { by: m.by }) : t('left.kicked') };
    forgetTable();
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    renderScreen();
  }
  else if (m.type === 'lobby') {
    const news = JSON.stringify(m) !== JSON.stringify(S.lobby);
    S.lobby = m;
    if (!S.joined && news) renderLobby();
  }
  else if (m.type === 'table_created') {
    // We asked for it: sit down there, as its host.
    if (S.creating) {
      const password = S.creating.password;
      S.creating = null;
      sitAt(m.table, password);
    }
  }
  else if (m.type === 'error') {
    if (!S.joined || S.rejoining) {
      S.rejoining = false;
      S.joined = false;
      S.state = null;
      // What can be put right in the window that asked is said there; the
      // rest (the name is taken, the table is gone) in the lobby behind it.
      const box = S.creating ? $('create') : ['bad_password', 'password_wait'].includes(m.code) ? $('password') : null;
      const inside = box && box.open;
      if (inside) dialogError(box, errorText(S.lang, m));
      if (inside && box === $('password')) $('table-password').select();   // to write it again
      for (const dialog of document.querySelectorAll('dialog[open]')) if (dialog !== box) dialog.close();
      S.joinError = inside ? null : m;
      S.creating = null;
      forgetTable();
      renderScreen();
    }
    else {
      S.answered = null;         // refused: it may be pressed again
      notice(errorText(S.lang, m));
    }
  }
}

// ---------------------------------------------------------------- drawing

function renderConnection() {
  const conn = $('conn');
  conn.className = 'conn ' + (S.online ? 'online' : S.wasOnline ? 'offline' : '');
  conn.textContent = t(S.online ? 'conn.online' : S.wasOnline ? 'conn.offline' : 'conn.connecting');
}

// Everything whose words depend only on the language.
function renderStatic() {
  document.documentElement.lang = S.lang === 'zh' ? 'zh-CN' : 'en';
  $('title').textContent = t('title');
  $('lang').textContent = t('lang.switch');
  $('lang').setAttribute('aria-label', t('lang.switch.label'));
  $('lobby-title').textContent = t('lobby.title');
  $('join-label').textContent = t('join.name');
  $('create-open').textContent = t('create.open');
  $('join-hint').textContent = t('lobby.hint');
  $('tab-log').textContent = t('log.title');
  $('tab-chat-label').textContent = t('side.chat');
  $('chat-send').setAttribute('aria-label', t('chat.send'));
  $('chat-send').title = t('chat.send');
  renderPhrases();
  $('summary-button').textContent = t('summary.button');
  $('summary-button').hidden = !S.summary;
  $('end-game').textContent = t('manage.end');
  $('new-game').textContent = t('manage.new');
  $('leave').textContent = t('manage.leave');
  $('close-table').textContent = t('manage.close');
  $('side-open-label').textContent = t('side.chat');
  $('more').setAttribute('aria-label', t('more.label'));
  $('more').title = t('more.label');
  $('side-close').textContent = t('sheet.done');
  renderConnection();
}

function renderScreen() {
  $('join').hidden = S.joined;
  $('game').hidden = !S.joined;
  // At a table a phone shows one screen that does not scroll.
  document.body.classList.toggle('seated', S.joined);
  $('side-open').hidden = !S.joined;
  $('more').hidden = !S.joined;
  if (!S.joined) {
    $('manage').hidden = true;
    $('meta').textContent = '';   // no table: nothing to say about one
    document.title = t('title');
  }
  $('join-error').textContent = !S.joinError ? '' : S.joinError.text || errorText(S.lang, S.joinError);
  if (S.joined) renderGame();
  else renderLobby();
}

// ---------------------------------------------------------------- the lobby

// The main table keeps the server's default name in English; the page words it.
const tableName = (id, name) => (id === 1 && name === 'Main table' ? t('table.main.name') : name);

function renderLobby() {
  const tables = (S.lobby && S.lobby.tables) || [];
  if (tables.length === 0) {
    fill($('tables'), el('li', { class: 'hint' }, t('lobby.empty')));
  }
  else {
    fill($('tables'), tables.map((tb) => el('li', { class: 'table-row' },
      el('div', { class: 'ticon ' + (tb.main ? 'main' : 'n' + (tb.id % 4)), 'aria-hidden': 'true' },
         tb.main ? '♠' : ['♣', '♥', '♦', '♠'][tb.id % 4]),
      el('div', { class: 'tinfo' },
        el('div', { class: 'tname' }, tableName(tb.id, tb.name),
           tb.main && tableName(tb.id, tb.name) === tb.name && el('span', { class: 'tag' }, t('table.main')),
           tb.private && el('span', { class: 'tag' }, t('table.private')),
           tb.playing && el('span', { class: 'tag playing' }, t('table.playing'))),
        el('div', { class: 'tmeta' }, [
          t('table.blinds', { sb: tb.blinds[0], bb: tb.blinds[1] }),
          t('table.chips', { n: formatChips(tb.chips) }),
          t('table.people' + (tb.bots > 1 ? '.bots' : tb.bots > 0 ? '.bot' : ''), { n: tb.people, bots: tb.bots, max: tb.max }),
          tb.host ? t('table.host', { name: tb.host }) : null,
        ].filter(Boolean).map((words, i) => [i > 0 ? ' · ' : null, el('span', {}, words)]).flat())),
      el('button', { class: 'get', type: 'button', disabled: tb.seats >= tb.max,
                     onclick: () => enterTable(tb) }, t('table.enter')))));
  }
  $('create-open').disabled = Boolean(S.lobby && !S.lobby.can_create);
}

// The name in the box, remembered; null (and a word why) when it is empty.
function myName() {
  const name = $('name').value.trim();
  if (!name) {
    S.joinError = { text: t('name.need') };
    renderScreen();
    $('name').focus();
    return null;
  }
  remember(localStorage, 'th.name', name);
  return name;
}

function enterTable(tb) {
  if (!myName()) return;
  if (tb.private) askPassword(tb);
  else sitAt(tb.id, '');
}

function sitAt(id, password) {
  S.joinError = null;
  S.wantName = myName() || S.wantName;
  S.wantTable = id;
  S.wantPassword = password;
  // Sitting down by hand is a fresh start: what an earlier table logged is gone.
  S.log = [];
  S.summary = null;
  remember(sessionStorage, 'th.log', '[]');
  remember(sessionStorage, 'th.summary', 'null');
  renderLog();
  renderStatic();
  $('join-error').textContent = '';
  if (S.online) sendJoin();   // otherwise it is sent as soon as the connection opens
}

// Something is wrong with what was asked for in this window.
function dialogError(box, text) {
  box.querySelector('.error').textContent = text;
}

function askPassword(tb) {
  const box = $('password');
  const input = el('input', { id: 'table-password', type: 'password', maxlength: 32, autocomplete: 'off' });
  const go = () => {
    if (!input.value) return;
    dialogError(box, '');
    sitAt(tb.id, input.value);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  fill(box,
    el('div', { class: 'head' },
      el('h2', {}, t('password.title', { name: tableName(tb.id, tb.name) })),
      el('button', { class: 'quiet', type: 'button', onclick: () => box.close() }, t('summary.close'))),
    el('div', { class: 'body form-grid' }, input, el('p', { class: 'error', role: 'alert' })),
    el('div', { class: 'foot' }, el('button', { class: 'primary', type: 'button', onclick: go }, t('password.button'))));
  box.showModal();
  input.focus();
}

const BLINDS = [[1, 2], [2, 5], [5, 10]];
const DEPTHS = [50, 100, 200];   // starting chips, in big blinds

function showCreate() {
  const name = myName();
  if (!name) return;
  const box = $('create');
  const tname = el('input', { id: 'create-name', maxlength: 24,
                              value: namedAfter(name, (short) => t('create.default', { name: short }), 24) });
  const blinds = el('select', { id: 'create-blinds' },
    BLINDS.map(([sb, bb], i) => el('option', { value: i }, `${sb}/${bb}`)));
  const chips = el('select', { id: 'create-chips' });
  const fillChips = () => {
    const bb = BLINDS[Number(blinds.value)][1];
    fill(chips, DEPTHS.map((d) => el('option', { value: d * bb, selected: d === 100 },
      t('create.chips.choice', { n: formatChips(d * bb), bb: d }))));
  };
  blinds.addEventListener('change', fillChips);
  fillChips();
  const password = el('input', { id: 'create-password', type: 'password', maxlength: 32, autocomplete: 'new-password' });
  const go = () => {
    if (S.creating) return;   // asked already
    if (!S.online) return dialogError(box, t('conn.offline'));
    dialogError(box, '');
    const [sb, bb] = BLINDS[Number(blinds.value)];
    S.creating = { password: password.value };
    S.joinError = null;
    send({ type: 'create_table', name: tname.value.trim(), blinds: [sb, bb], chips: Number(chips.value),
           password: password.value });
  };
  fill(box,
    el('div', { class: 'head' },
      el('h2', {}, t('create.title')),
      el('button', { class: 'quiet', type: 'button', onclick: () => box.close() }, t('summary.close'))),
    el('div', { class: 'body form-grid' },
      el('label', { for: 'create-name' }, t('create.name')), tname,
      el('label', { for: 'create-blinds' }, t('create.blinds')), blinds,
      el('label', { for: 'create-chips' }, t('create.chips')), chips,
      el('label', { for: 'create-password' }, t('create.password')), password,
      el('p', { class: 'error', role: 'alert' })),
    el('div', { class: 'foot' }, el('button', { class: 'primary', type: 'button', onclick: go }, t('create.button'))));
  box.showModal();
}

function renderAll() {
  renderStatic();
  renderScreen();
  renderLog();
  if ($('summary').open) renderSummary();
  if ($('standings').open) renderStandings();
  if ($('bots').open) renderAddBots();
}

function renderGame() {
  const st = S.state;
  const yours = Boolean(st && st.actions);
  document.title = (yours ? '● ' + t('turn.yours') + ' · ' : '') + t('title');
  if (!st) return;
  // Anyone seated may leave, or ask to end or restart (alone with bots it
  // happens at once; with other people they all have to agree).
  $('manage').hidden = !st.seats[st.you];
  $('end-game').hidden = Boolean(st.game_over);
  // The host may close a table of their own; the main table always stays.
  $('close-table').hidden = !(st.host === st.you && st.table && st.table.id !== 1);
  fill($('meta'), st.table && el('b', {}, tableName(st.table.id, st.table.name)),
       el('span', {}, (st.hand > 0 ? t('meta.hand', { n: st.hand }) + ' · ' : '') +
                      t('meta.blinds', { sb: st.blinds[0], bb: st.blinds[1] })));
  // A new state (not the same one drawn again, say in another language):
  // what changed since the last one is shown moving.
  const fresh = st !== S.drawn;
  const before = fresh ? chipsBefore() : null;
  renderVote(st);
  renderChatControls(st);
  // The seats last: they are fitted to the room your buttons leave and to the board.
  renderActions(st);
  renderCenter(st);
  renderSeats(st);
  if (fresh) {
    animateChange(S.drawn, st, before);
    S.drawn = st;
  }
  // Every redraw makes new cards: those still on their way carry on.
  if (S.dealing && S.dealing.hand === st.hand && st.stage !== 'waiting') animateDeal(st, S.dealing.at);
  tick();
}

function renderSeats(st) {
  const live = st.stage !== 'waiting';
  const winners = live ? [] : (st.result || []).map((r) => r.seat);
  const moves = lastMoves(S.log);
  const nodes = [];
  // On a phone the seats are spaced along the edge of the ring, for its
  // shape, so the ones at the ends do not crowd.
  const ring = $('seats');
  S.shape = compact.matches && ring.clientWidth > 0 ? ring.clientHeight / ring.clientWidth : null;
  for (const seat of st.seats) {
    const at = seatPosition(seat.seat, st.you, st.seats.length, 1, S.shape);
    const mine = seat.seat === st.you;
    const out = isOut(seat);
    const holding = live && (seat.status === 'active' || seat.status === 'allin' || seat.in_hand);

    let cards = [];
    if (seat.cards) cards = seat.cards.map(cardEl);
    else if (holding) cards = [cardEl('back'), cardEl('back')];

    const badges = [];
    if (st.hand > 0 && st.dealer === seat.seat) {
      badges.push(el('span', { class: 'badge dealer', title: t('badge.dealer.label') }, t('badge.dealer')));
    }
    if (st.small_blind === seat.seat) {
      // With two players the dealer posts the small blind: two marks, less room.
      badges.push(el('span', { class: 'badge', title: t('badge.small_blind.label') },
                     t(badges.length > 0 ? 'badge.small_blind.short' : 'badge.small_blind')));
    }
    if (st.big_blind === seat.seat) {
      badges.push(el('span', { class: 'badge', title: t('badge.big_blind.label') }, t('badge.big_blind')));
    }

    const turn = st.turn === seat.seat;
    const classes = ['seat', mine && 'me', turn && 'turn', winners.includes(seat.seat) && 'winner', out && 'out',
                     seat.status === 'folded' && 'folded',
                     // where a chat bubble has room
                     at.y < 30 && 'far', at.x < 25 && 'left', at.x > 75 && 'right'];
    // The host may send anyone else away: a bot at once, a person after asking.
    const kick = () => send({ type: 'kick', seat: seat.seat });
    // A bot goes at once (×); for a person a menu: mute in chat, or remove.
    const hosting = st.host === st.you && !mine && seat.status !== 'left';
    const remove = !hosting ? null
      : seat.bot ? el('button', { class: 'remove', type: 'button', title: t('kick.label', { name: seat.name }),
                                  'aria-label': t('kick.label', { name: seat.name }), onclick: kick }, '×')
      : el('button', { class: 'remove more', type: 'button', title: t('seat.menu', { name: seat.name }),
                       'aria-label': t('seat.menu', { name: seat.name }), 'aria-haspopup': 'menu',
                       onclick: (e) => openSeatMenu(seat.name, e.currentTarget) }, '•••');
    // Names are drawn in capitals, unless that would make two of them the same.
    const alike = st.seats.some((other) => other !== seat && other.name.toUpperCase() === seat.name.toUpperCase());
    // A plate like the ones on televised tournaments: the picture over the
    // chips, the cards standing on the name, and what the player just did.
    nodes.push(el('div', { class: classes.filter(Boolean).join(' '), 'data-seat': seat.seat, style: `left:${at.x}%;top:${at.y}%` },
      el('div', { class: 'plate' },
        faceEl(seat),
        el('div', { class: 'cards' }, cards),
        el('div', { class: 'badges' }, badges),
        el('div', { class: 'name' + (alike ? ' as-written' : ''), title: seat.name },
          el('span', { class: 'words' }, mine ? `${seat.name} (${t('you')})` : seat.name),
          st.host === seat.seat && el('span', { class: 'host', title: t('badge.host.label') }, '★'),
          seat.muted && el('span', { class: 'tag' }, t('muted.tag'))),
        el('div', { class: 'stack' }, formatChips(seat.stack)),
        lineEl(st, seat, moves.get(seat.name)),
        remove,
        bubbleEl(seat.name))));

    if (seat.bet > 0) {
      nodes.push(el('div', { class: 'bet', 'data-seat': seat.seat }, formatChips(seat.bet)));
    }
  }
  fill($('seats'), nodes);
  fitPlates();
  placeBets();
}

// The line under the name (see seatLine); with a clock while it is their turn
// or while a lost connection may still come back.
function lineEl(st, seat, move) {
  const { key, style, n, hand } = seatLine(st, seat, move);
  const words = t(key, { n: formatChips(n), hand: handName(S.lang, hand) });
  const waiting = key === 'status.away';
  return el('div', { class: 'line ' + style, title: waiting ? null : words,
                     'data-away-until': waiting ? Date.now() + n * 1000 : null },
            words, style === 'turn' && S.turnEndsAt ? [' ', el('span', { class: 'timer' })] : null);
}

// Two winners, or a long name: the result takes more lines than the pot did.
// They hang down towards your cards, so that the board stays where it is. Only
// a table too low for that lets the board make way.
function hangResult() {
  const result = document.querySelector('#center .result'), hand = document.querySelector('.seat.me .cards');
  if (!result || !hand) return;
  result.style.marginBottom = '';
  const box = result.getBoundingClientRect(), room = hand.getBoundingClientRect().top - 4 - box.bottom;
  const more = box.height - parseFloat(getComputedStyle(result).minHeight);
  if (more < 1) return;
  // The middle of the table is centred: what is not counted here moves it down by half.
  result.style.marginBottom = -Math.max(-14, Math.min(more, 2 * room)) + 'px';
}

// Many players at a small table: every plate shrinks, just enough that no two
// touch; and those at the sides make way for the cards in the middle.
function fitPlates() {
  hangResult();
  const ring = $('seats'), seats = [...ring.querySelectorAll('.seat')], least = 0.65;
  for (const seat of seats) seat.style.marginLeft = '';
  ring.style.setProperty('--fit', 1);
  const fit = plateFit(seats.map((seat) => boxOn(ring, seat)), 6, least);
  ring.style.setProperty('--fit', fit);
  const cards = document.querySelector('#center .board');
  if (!cards) return;
  const plates = seats.map((seat) => boxOn(ring, seat)), table = boxOn(ring, $('table'));
  const edge = table.width / 2 + 6;        // a little into the margin around the table
  const across = clearOfBoard(plates, boxOn(ring, cards), 4, table.x - edge, table.x + edge);
  seats.forEach((seat, i) => { seat.style.marginLeft = across[i] - plates[i].x + 'px'; });
  // Nearer to their neighbours now, perhaps.
  ring.style.setProperty('--fit', fit * plateFit(plates.map((plate, i) => ({ ...plate, x: across[i] })), 6, least / fit));
}

// Where something lies on the ring: its middle and its size.
function boxOn(ring, node) {
  const from = ring.getBoundingClientRect(), r = node.getBoundingClientRect();
  return { x: r.left + r.width / 2 - from.left, y: r.top + r.height / 2 - from.top, width: r.width, height: r.height };
}

// Put each bet on the felt just inside its seat. Needs the seats' real sizes,
// so it runs after they are on the page, and again when the window changes.
function placeBets() {
  const ring = $('seats');
  const middle = { x: ring.clientWidth / 2, y: ring.clientHeight / 2 };
  const cards = document.querySelector('#center .board');
  const board = cards && boxOn(ring, cards);
  for (const chips of ring.querySelectorAll('.bet')) {
    const seat = ring.querySelector(`.seat[data-seat="${chips.dataset.seat}"]`);
    if (!seat) continue;
    // Room for half the plate and half the chips, whichever side they meet on.
    const width = chips.offsetWidth, height = chips.offsetHeight, plate = boxOn(ring, seat);
    let at = chipPlace(plate, middle, { width: plate.width + width, height: plate.height + height }, 6);
    // Your cards reach up towards the pot: your chips lie beside them.
    const hand = seat.classList.contains('me') && boxOn(ring, seat.querySelector('.cards'));
    if (hand && hand.width > 0) at = { x: hand.x + (hand.width + width) / 2 + 8, y: hand.y - hand.height * 0.15 };
    if (board) at = besideBoard({ ...at, width, height }, board, plate, 4);
    chips.style.left = at.x + 'px';
    chips.style.top = at.y + 'px';
  }
}

// ---------------------------------------------------------------- motion
// Cards are dealt from the middle of the table, bets slide out of the seats
// and into the pot, the pot goes to whoever won it, new cards turn over.
// Every state redraws the table, so this compares the state before with the
// one now and moves the new elements from where things were. With reduced
// motion asked for, nothing moves.

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const DEAL_GAP = 45;     // ms between one card and the next
const DEAL_TIME = 320;   // ms for a card to reach its seat
const stillPlease = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function middleOf(node) {
  const r = node.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width };
}

const seatNode = (seat) => document.querySelector(`#seats .seat[data-seat="${seat}"]`);

// Where the chips lie before a redraw: each bet on the felt (none on a narrow
// screen, where bets are written in the seat), and the pot.
function chipsBefore() {
  const bets = new Map();
  for (const chips of document.querySelectorAll('#seats .bet')) {
    const at = middleOf(chips);
    if (at.width > 0) bets.set(Number(chips.dataset.seat), at);
  }
  const pot = document.querySelector('#center .pot');
  return { bets, pot: pot ? middleOf(pot) : null };
}

// A pile of chips that flies over the page from one point to another, then goes.
function flyChips(from, to, words, delay = 0) {
  const ghost = el('div', { class: 'bet flying', style: `left:${from.x}px;top:${from.y}px` }, words);
  document.body.append(ghost);
  const move = ghost.animate([
    { transform: 'translate(-50%, -50%)', opacity: 1 },
    { opacity: 1, offset: 0.75 },
    { transform: `translate(calc(-50% + ${to.x - from.x}px), calc(-50% + ${to.y - from.y}px)) scale(0.8)`, opacity: 0 },
  ], { duration: 480, delay, easing: EASE, fill: 'both' });
  move.onfinish = () => ghost.remove();
  move.oncancel = () => ghost.remove();
}

// Cards turning face up, one after another.
function flipIn(cards, delay = 0) {
  cards.forEach((card, i) => card.animate([
    { transform: 'perspective(500px) rotateY(-90deg) scale(0.92)', opacity: 0.3 },
    { transform: 'none', opacity: 1 },
  ], { duration: 340, delay: delay + i * 90, easing: EASE, fill: 'backwards' }));
}

// The cards of a new hand, one at a time from the middle, starting left of
// the dealer and going round twice. Run again after every redraw while the
// deal lasts, picking up where it was.
function animateDeal(st, startedAt) {
  const elapsed = performance.now() - startedAt;
  const n = st.seats.length;
  const holders = [];
  for (let k = 1; k <= n; k++) {
    const seat = (st.dealer + k) % n;
    const node = seatNode(seat);
    if (node && node.querySelector('.cards .card')) holders.push(node);
  }
  const total = (2 * holders.length) * DEAL_GAP + DEAL_TIME + 400;
  if (elapsed > total) {
    S.dealing = null;
    return;
  }
  const from = middleOf($('center'));
  holders.forEach((node, i) => {
    node.querySelectorAll('.cards .card').forEach((card, round) => {
      const at = middleOf(card);
      const deal = card.animate([
        { transform: `translate(${from.x - at.x}px, ${from.y - at.y}px) scale(0.6) rotate(-10deg)`, opacity: 0 },
        { opacity: 1, offset: 0.2 },
        { transform: 'none', opacity: 1 },
      ], { duration: DEAL_TIME, delay: (round * holders.length + i) * DEAL_GAP, easing: EASE, fill: 'backwards' });
      deal.currentTime = elapsed;
    });
  });
}

function animateChange(prev, st, before) {
  if (!prev || stillPlease() || document.hidden) return;
  if ((prev.table && prev.table.id) !== (st.table && st.table.id)) return;
  const live = st.stage !== 'waiting';
  const sameHand = prev.hand === st.hand;
  const sameRound = sameHand && prev.stage === st.stage;

  if (!sameHand && live) {
    S.dealing = { hand: st.hand, at: performance.now() };   // drawn by renderGame
  }

  // Bets put in since the last state slide out of their seat.
  for (const chips of document.querySelectorAll('#seats .bet')) {
    const seat = Number(chips.dataset.seat);
    const was = sameRound && prev.seats[seat] ? prev.seats[seat].bet : 0;
    const node = seatNode(seat);
    if (!node || st.seats[seat].bet <= was) continue;
    const from = middleOf(node.querySelector('.plate') || node), at = middleOf(chips);
    if (at.width === 0) continue;
    chips.animate([
      { transform: `translate(calc(-50% + ${from.x - at.x}px), calc(-50% + ${from.y - at.y}px)) scale(0.6)`, opacity: 0 },
      { transform: 'translate(-50%, -50%)', opacity: 1 },
    ], { duration: 300, easing: EASE });
  }

  // The round is over: what lay in front of the seats goes into the pot.
  let gathered = false;
  if (sameHand && !sameRound) {
    const pot = document.querySelector('#center .pot');
    const to = pot ? middleOf(pot) : before.pot || middleOf($('center'));
    for (const [seat, at] of before.bets) {
      const bet = prev.seats[seat] ? prev.seats[seat].bet : 0;
      if (bet > 0) {
        flyChips(at, to, formatChips(bet));
        gathered = true;
      }
    }
  }

  // New cards on the board turn over.
  if (sameHand && st.board.length > prev.board.length) {
    const board = [...document.querySelectorAll('#center .board .card')];
    flipIn(board.slice(prev.board.length, st.board.length), gathered ? 250 : 0);
  }

  // Hands that are shown turn over: at the showdown, or before it when
  // everyone is all-in.
  if (sameHand && prev.stage !== 'waiting') {
    for (const seat of st.seats) {
      const had = prev.seats[seat.seat];
      const node = seatNode(seat.seat);
      if (seat.cards && had && !had.cards && node) flipIn([...node.querySelectorAll('.cards .card')]);
    }
  }

  // The hand is over: the pot goes to whoever won it.
  if (sameHand && prev.stage !== 'waiting' && !live) {
    const from = before.pot || middleOf($('center'));
    for (const r of st.result || []) {
      const node = seatNode(r.seat);
      if (node) flyChips(from, middleOf(node.querySelector('.plate') || node), formatChips(r.amount), gathered ? 420 : 150);
    }
  }
}

// A vote to end or restart: what is asked, who still has to answer, and for
// a player who has not answered yet, the two answers.
function renderVote(st) {
  const box = $('vote');
  const vote = st.vote;
  box.hidden = !vote;
  if (!vote) { fill(box); return; }
  const me = st.seats[st.you];
  const mine = me && vote.waiting.includes(me.name);
  const answer = (agree) => send({ type: 'vote', agree });
  fill(box,
    el('span', { class: 'what' }, t('vote.' + vote.kind, { name: vote.by })),
    el('span', { class: 'who' }, vote.waiting.length > 0 ? t('vote.waiting', { names: vote.waiting.join(', ') }) : ''),
    el('span', { class: 'left', 'data-vote-countdown': true }),
    mine ? el('div', { class: 'buttons' },
      el('button', { type: 'button', onclick: () => answer(false) }, t('vote.decline')),
      el('button', { class: 'primary', type: 'button', onclick: () => answer(true) }, t('vote.agree'))) : null);
}

function renderCenter(st) {
  const live = st.stage !== 'waiting';
  const results = (!live && st.result) || [];
  const nodes = [st.game_over ? el('div', { class: 'over' }, t('over.title'))
                              : el('div', { class: 'stage' }, t('stage.' + st.stage))];
  // The places for the five cards are always there, and the result has the
  // pot's, so that nothing moves when a hand begins or ends.
  nodes.push(el('div', { class: 'board' }, [0, 1, 2, 3, 4].map((i) => cardEl(st.board[i] || 'slot'))));
  // Several winners on a phone: a short line each, their plates say with what.
  const short = compact.matches && results.length > 1;
  nodes.push(live
    ? el('div', { class: 'pot' }, el('span', {}, t('pot')), el('b', {}, formatChips(st.pot)))
    : el('div', { class: 'result' }, results.map((r) => el('div', {},
        t(r.hand && !short ? 'result.win.hand' : 'result.win',
          { name: r.name, n: formatChips(r.amount), hand: handName(S.lang, r.hand) })))));
  fill($('center'), nodes);
}

// The box under the table. It is always the same size, so that nothing jumps
// from one turn to the next: what you decide with stays in its place, dimmed
// while the others act. When there is something else to say or press, that
// takes its place, and its room.
function renderActions(st) {
  const instead = otherActions(st);
  const decision = decisionEl(instead ? { ...st, actions: null } : st);
  decision.classList.toggle('room', Boolean(instead));
  fill($('actions'), decision, instead ? el('div', { class: 'now' }, instead) : null);
  // Other buttons in the same place: see the listener on #actions.
  const face = instead ? $('actions').lastChild.textContent : decisionKey(st);
  if (face !== S.face) S.facedAt = Date.now();
  S.face = face;
}

// What a button under the table sends: once, however often it is pressed before
// the server has answered. A second "Check" would count for the next card.
function sendOnce(message) {
  if (S.answered === S.state) return;
  S.answered = S.state;
  send(message);
}

// Whose turn it is and what it costs to stay in.
function turnLine(st, words) {
  const me = st.seats[st.you];
  const owed = toCall(st);
  return el('div', { class: 'status-line' + (st.actions ? ' yours' : '') },
    el('span', { class: 'words' }, words),
    owed > 0 ? el('span', { class: 'to-call' }, t('turn.call') + ' ', el('b', {}, formatChips(owed))) : null,
    // What your cards make with the board; and the keys, while they do something.
    st.your_hand && me && me.cards
      ? el('span', { class: 'made' }, el('span', { class: 'label' }, t('your.hand', { hand: '' })), handName(S.lang, st.your_hand)) : null,
    st.actions ? el('span', { class: 'keys' }, t('keys.hint')) : null);
}

// Whose turn it is, for everyone but them.
function turnWords(st) {
  const who = st.seats[st.turn];
  return st.actions ? t('turn.yours') : who ? t('turn.other', { name: who.name }) : t('turn.none');
}

// What there is to say and press for someone who has no part in a hand.
// Null for a player in the hand that is going on.
function otherActions(st) {
  const me = st.seats[st.you];
  if (st.game_over) {
    return [el('div', { class: 'status-line' }, t('over.line')), el('div', { class: 'buttons' },
      el('button', { class: 'primary', type: 'button', onclick: () => sendOnce({ type: 'new_game' }) }, t('manage.new')),
      el('button', { type: 'button', onclick: showStandings }, t('over.show')))];
  }

  // Ran out of time twice: not dealt in until they say they are here.
  if (me && me.idle) {
    return [el('div', { class: 'status-line' }, t('idle.line')), el('div', { class: 'buttons' },
      el('button', { class: 'primary', type: 'button', onclick: () => sendOnce({ type: 'back' }) }, t('idle.back')))];
  }

  // Out of chips: buy in again (it counts against you in the results).
  const busted = me && me.stack === 0 && !(st.stage !== 'waiting' && ['active', 'allin'].includes(me.status));
  const rebuy = busted
    ? el('button', { class: 'primary', type: 'button', onclick: () => sendOnce({ type: 'rebuy' }) },
         t('rebuy', { n: formatChips(st.starting_chips || 0) }))
    : null;

  if (st.stage === 'waiting') {
    const ready = st.seats.filter((seat) => seat.status === 'ready').length;
    // Only the host deals and adds bots (anyone, when there is no host, or
    // when the host does not respond: whoever does it is the host then).
    const absent = Boolean(st.host_idle) && st.host !== st.you;
    const leads = st.host == null || st.host < 0 || st.host === st.you || absent;
    const host = st.seats[st.host];
    const line = st.next_hand_in != null ? el('div', { class: 'status-line', 'data-countdown': true })
               : busted ? el('div', { class: 'status-line' }, t('start.busted'))
               : absent && host ? el('div', { class: 'status-line' }, t('start.host.idle', { name: host.name }))
               : ready < 2 ? el('div', { class: 'status-line' }, t('start.need'))
               : !leads && host ? el('div', { class: 'status-line' }, t('start.host', { name: host.name }))
               : null;
    return [line, el('div', { class: 'buttons' },
      rebuy,
      leads ? el('button', { class: rebuy ? '' : 'primary', type: 'button', disabled: ready < 2, onclick: () => sendOnce({ type: 'start' }) },
                 t(st.hand > 0 ? 'start.next' : 'start')) : null,
      // Alone at the table, adding a bot is the next step: that button leads then.
      leads ? el('button', { class: ready < 2 && !rebuy ? 'primary' : '', type: 'button', onclick: showAddBots }, t('bots.add')) : null)];
  }

  // A hand is going on, but without them.
  if (!me || !['active', 'allin', 'folded'].includes(me.status)) {
    return [turnLine(st, me && me.status === 'sitting_out' ? t('turn.watching') : turnWords(st)),
            rebuy ? el('div', { class: 'buttons' }, rebuy) : null];
  }
  return null;
}

// Fold, check or call, raise, and how much: always all of it, each in its own
// place. What cannot be used now is dimmed.
function decisionEl(st) {
  const me = st.seats[st.you];
  const a = st.actions;                 // only on your turn
  const sizes = raiseSizes(st);         // only when you may raise
  const opening = st.current_bet === 0;
  const act = (action, amount) => sendOnce(amount == null ? { type: 'action', action } : { type: 'action', action, amount });

  // Nobody gives up a hand by mistake that they can stay in for nothing.
  const fold = el('button', { class: 'fold', type: 'button', 'data-key': 'f', disabled: !a || a.check,
                              onclick: () => act('fold') }, t('action.fold'));
  const allIn = Boolean(a) && !a.check && a.call >= me.stack;     // long words, and no raise to press: its room too
  const stay = el('button', { class: allIn ? 'wide' : null, type: 'button', 'data-key': 'c', disabled: !a,
                              onclick: () => act(a.check ? 'check' : 'call') },
    !a ? t(toCall(st) > 0 ? 'action.call.plain' : 'action.check')
    : a.check ? t('action.check')
    : t(allIn ? 'action.call.allin' : 'action.call', { n: formatChips(a.call) }));
  const raise = el('button', { class: 'primary', type: 'button', disabled: !sizes,
                               onclick: () => act('raise', S.raiseTo) }, t(opening ? 'bet.label' : 'action.raise.plain'));

  const { min, max, half, pot } = sizes || { min: 0, max: 0, half: 0, pot: 0 };
  const label = t(opening ? 'bet.label' : 'raise.label');
  const slider = el('input', { type: 'range', min, max, step: 1, value: min, disabled: !sizes, 'aria-label': label });
  const number = el('input', { type: 'number', min, max, step: 1, disabled: !sizes, 'data-key': 'r', 'aria-label': label });
  const presets = [['preset.min', min], ['preset.half', half], ['preset.pot', pot], ['preset.max', max]].map(([key, size]) =>
    ({ size, button: el('button', { class: 'small', type: 'button', disabled: !sizes, onclick: () => set(size, null) }, t(key)) }));

  const set = (value, from) => {
    S.raiseTo = clampRaise(value, sizes);
    if (from !== slider) slider.value = S.raiseTo;
    if (from !== number) number.value = S.raiseTo;
    raise.textContent = t(S.raiseTo >= max ? 'action.allin' : opening ? 'action.bet' : 'action.raise', { n: formatChips(S.raiseTo) });
    const share = max > min ? (S.raiseTo - min) / (max - min) : 1;
    slider.style.setProperty('--filled', (share * 100).toFixed(1) + '%');
    const chosen = presets.find((p) => p.size === S.raiseTo);
    for (const p of presets) p.button.classList.toggle('on', p === chosen);
  };
  if (sizes) {
    set(S.raiseTo, null);
    slider.addEventListener('input', () => set(slider.value, slider));
    // While typing, a half-written number is left alone; it is checked on leaving the box.
    number.addEventListener('input', () => {
      const typed = Number(number.value);
      if (Number.isInteger(typed) && typed >= min && typed <= max) set(typed, number);
    });
    number.addEventListener('change', () => set(number.value, null));
    number.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { set(number.value, null); act('raise', S.raiseTo); }
    });
  }

  return el('div', { class: 'decision' },
    turnLine(st, turnWords(st)),
    el('div', { class: 'buttons' }, fold, stay, raise),
    el('div', { class: 'raise-row' }, el('span', { class: 'label' }, label), number, slider,
      el('div', { class: 'segmented' }, presets.map((p) => p.button))));
}

// One line of the log; `only` appends just that event instead of redrawing.
function logLine(event) {
  const kind = event.kind || '';
  const style = kind === 'hand_start' ? 'hand-start' : kind === 'win' ? 'win'
              : ['flop', 'turn', 'river'].includes(kind) ? 'street' : '';
  return el('li', { class: style }, eventNodes(event));
}

function renderLog(only) {
  const log = $('log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  if (only && log.children.length > 0 && !log.querySelector('.empty')) {
    log.append(logLine(only));
    while (log.children.length > 400) log.firstChild.remove();
  }
  else if (S.log.length === 0) {
    fill(log, el('li', { class: 'empty' }, t('log.empty')));
  }
  else {
    fill(log, S.log.map(logLine));
  }
  if (atBottom || !only) log.scrollTop = log.scrollHeight;
}

// ---------------------------------------------------------------- chat

const PHRASES = ['good_luck', 'nice_hand', 'well_played', 'thinking', 'wow', 'gg'];

const myOwnName = () => (S.state && S.state.seats[S.state.you] ? S.state.seats[S.state.you].name : S.wantName);

// A quick phrase in the reader's language; anything else as it was typed.
const chatWords = (m) => (m.phrase && hasString('en', 'phrase.' + m.phrase) ? t('phrase.' + m.phrase) : String(m.text || ''));

// The side panel shows the hand log or the chat; the chat tab counts what came in unseen.
function renderSide() {
  const chat = S.side === 'chat';
  if (chatInSight()) S.unread = 0;
  $('log').hidden = chat;
  $('chat').hidden = !chat;
  $('tab-log').classList.toggle('on', !chat);
  $('tab-chat').classList.toggle('on', chat);
  $('tab-log').setAttribute('aria-selected', String(!chat));
  $('tab-chat').setAttribute('aria-selected', String(chat));
  const count = S.unread > 99 ? '99+' : String(S.unread);
  for (const badge of [$('unread'), $('side-unread')]) {
    badge.hidden = S.unread === 0;
    badge.textContent = count;
  }
}

function openSheet(which) {
  S.sheet = true;
  document.body.classList.add('sheet-open');
  showSide(which);
}

function closeSheet() {
  if (!S.sheet) return;
  S.sheet = false;
  document.body.classList.remove('sheet-open');
  if (document.activeElement && $('game').querySelector('.side').contains(document.activeElement)) {
    document.activeElement.blur();   // put the phone's keyboard away too
  }
  renderSide();
}

function showSide(which) {
  S.side = which;
  remember(sessionStorage, 'th.side', which);
  renderSide();
  if (which === 'chat') {
    const lines = $('chat-lines');
    lines.scrollTop = lines.scrollHeight;
  }
  else {
    $('log').scrollTop = $('log').scrollHeight;
  }
}

// Like Messages: your own lines on the right in blue, others on the left in
// grey with the name over the first of a run.
function renderChat() {
  const box = $('chat-lines');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const me = myOwnName();
  if (S.chat.length === 0) {
    fill(box, el('li', { class: 'empty' }, t('chat.empty')));
  }
  else {
    fill(box, S.chat.map((m, i) => {
      const mine = m.name === me;
      const run = i > 0 && S.chat[i - 1].name === m.name;
      return el('li', { class: 'msg' + (mine ? ' mine' : '') + (run ? ' run' : '') },
        !mine && !run ? el('div', { class: 'from' }, m.name) : null,
        el('div', { class: 'text' }, chatWords(m)));
    }));
  }
  const last = S.chat[S.chat.length - 1];
  if (atBottom || (last && last.name === me)) box.scrollTop = box.scrollHeight;
  renderSide();
}

function renderPhrases() {
  fill($('phrases'), PHRASES.map((id) => el('button', { type: 'button', class: 'phrase',
    onclick: () => send({ type: 'chat', phrase: id }) }, t('phrase.' + id))));
  $('phrases').setAttribute('aria-label', t('chat.phrases'));
  renderChatControls(S.state);
  renderChat();
}

// Muted by the host: nothing to type into.
function renderChatControls(st) {
  const me = st && st.seats[st.you];
  const muted = Boolean(me && me.muted);
  $('chat-input').disabled = muted;
  $('chat-send').disabled = muted;
  $('chat-input').placeholder = t(muted ? 'chat.muted' : 'chat.placeholder');
  for (const b of $('phrases').children) b.disabled = muted;
}

// What someone just said, in a bubble over their seat for a few seconds.
function bubbleEl(name, popping = false) {
  const bubble = S.bubbles.get(name);
  if (!bubble || Date.now() >= bubble.until) return null;
  return el('div', { class: 'say' + (popping ? ' pop' : ''), 'data-name': name, 'aria-hidden': 'true' },
            el('span', {}, bubble.text));
}

function popBubble(name) {
  if (!S.state) return;
  const seat = S.state.seats.find((s) => s.name === name);
  const plate = seat && document.querySelector(`#seats .seat[data-seat="${seat.seat}"] .plate`);
  if (!plate) return;
  for (const old of plate.querySelectorAll('.say')) old.remove();
  const bubble = bubbleEl(name, true);
  if (bubble) plate.append(bubble);
}

// The host's menu for a person's seat, like a context menu: mute or let chat
// again, and remove from the table.
function openSeatMenu(name, anchor) {
  closeMenu();
  const find = () => S.state && S.state.seats.find((s) => s.name === name);
  const seat = find();
  if (!seat) return;
  const item = (label, run, danger) => el('button', { type: 'button', role: 'menuitem', class: danger ? 'danger' : '',
    onclick: () => { closeMenu(); const now = find(); if (now) run(now); } }, label);
  const kick = (now) => confirmThen(t('confirm.kick', { name }), t('kick.label', { name }),
                                    () => { const still = find(); if (still) send({ type: 'kick', seat: still.seat }); });
  showMenu(t('seat.menu', { name }), anchor,
    item(t(seat.muted ? 'menu.unmute' : 'menu.mute'), (now) => send({ type: 'mute', seat: now.seat, muted: !now.muted })),
    item(t('menu.remove'), kick, true));
}

// On a phone the bar's buttons (end, restart, leave, close) are in a menu:
// each item presses the button it stands for.
function openMoreMenu(anchor) {
  closeMenu();
  const items = [...$('manage').querySelectorAll('button')].filter((b) => !b.hidden).map((b) =>
    el('button', { type: 'button', role: 'menuitem', class: b.classList.contains('destructive') ? 'danger' : '',
                   onclick: () => { closeMenu(); b.click(); } }, b.textContent));
  if (items.length > 0) showMenu(t('more.label'), anchor, ...items);
}

// A small menu by the button that opened it, below it if there is room.
function showMenu(label, anchor, ...items) {
  const menu = el('div', { id: 'seat-menu', class: 'menu', role: 'menu', 'aria-label': label }, ...items);
  document.body.append(menu);
  const at = anchor.getBoundingClientRect();
  const left = Math.min(at.left, window.innerWidth - menu.offsetWidth - 8);
  const below = at.bottom + 6 + menu.offsetHeight < window.innerHeight;
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top = (below ? at.bottom + 6 : at.top - 6 - menu.offsetHeight) + 'px';
  menu.querySelector('button').focus();
}

function closeMenu() {
  const menu = $('seat-menu');
  if (menu) menu.remove();
}

document.addEventListener('pointerdown', (e) => {
  const menu = $('seat-menu');
  if (menu && !menu.contains(e.target) && !e.target.closest('.more, .more-button')) closeMenu();
  // A tap outside the sheet puts it away, as on iOS. Not while a dialog it
  // opened (the last hand) is up.
  if (S.sheet && !e.target.closest('.side, #side-open, dialog')) closeSheet();
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeMenu(); closeSheet(); }
});
window.addEventListener('resize', closeMenu);
// Turned from a phone layout to a wide one (or back): the panel is a column or a sheet.
compact.addEventListener('change', () => { if (!compact.matches) closeSheet(); renderSide(); });

$('side-open').addEventListener('click', () => (S.sheet ? closeSheet() : openSheet('chat')));
$('side-close').addEventListener('click', closeSheet);
$('more').addEventListener('click', (e) => ($('seat-menu') ? closeMenu() : openMoreMenu(e.currentTarget)));
$('tab-log').addEventListener('click', () => showSide('log'));
$('tab-chat').addEventListener('click', () => showSide('chat'));
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  send({ type: 'chat', text });
  input.value = '';
});

function renderSummary() {
  const sum = S.summary;
  if (!sum) return;
  const body = [];
  for (const group of actionsByStreet(sum)) {
    body.push(el('h3', {}, t('stage.' + group.street), inlineCards(boardOn(group.street, sum.board))));
    body.push(el('ul', {}, group.actions.map((action) => el('li', {}, eventNodes(actionAsEvent(action))))));
  }

  body.push(el('h3', {}, t('summary.showdown')));
  if (sum.showdown && sum.showdown.length > 0) {
    body.push(el('ul', {}, sum.showdown.map((shown) => el('li', {},
      eventNodes({ kind: 'show', name: shown.name, cards: shown.cards, hand: shown.hand })))));
  }
  else {
    body.push(el('p', { class: 'hint' }, t('summary.no_showdown')));
  }

  body.push(el('h3', {}, t('summary.result'), el('span', {}, '· ' + t('summary.pot', { n: formatChips(sum.pot) }))));
  // A bet nobody called went back to the bettor and is not part of the pot.
  if (sum.returned && sum.returned.length > 0) {
    body.push(el('ul', {}, sum.returned.map((back) => el('li', {},
      eventNodes({ kind: 'uncalled', name: back.name, amount: back.amount })))));
  }
  const shown = new Map((sum.showdown || []).map((s) => [s.seat, s.cards]));
  body.push(el('table', { class: 'nets' }, el('tbody', {}, (sum.players || []).map((p) => {
    const cards = p.cards || shown.get(p.seat);
    const net = p.net || 0;
    return el('tr', {},
      el('td', {}, p.seat === sum.you ? `${p.name} (${t('you')})` : p.name),
      el('td', { class: 'cards-cell' }, cards ? inlineCards(cards) : ''),
      el('td', { class: net > 0 ? 'up' : net < 0 ? 'down' : '' }, (net > 0 ? '+' : '') + formatChips(net)));
  }))));

  fill($('summary'),
    el('div', { class: 'head' },
      el('h2', {}, t('summary.title', { n: sum.hand })),
      el('button', { class: 'quiet', type: 'button', onclick: () => $('summary').close() }, t('summary.close'))),
    el('div', { class: 'body' }, body));
}

// Who is up and who is down, once the game has been ended.
function renderStandings() {
  const st = S.state;
  if (!st || !st.standings) return;
  const rows = st.standings.map((row) => el('tr', { class: row.left ? 'gone' : null },
    el('td', {}, row.seat === st.you ? `${row.name} (${t('you')})` : row.name,
       row.bot && el('span', { class: 'tag' }, t('bot.tag')),
       row.left && el('span', { class: 'tag' }, t('standings.left'))),
    el('td', { class: 'chips' }, formatChips(row.stack)),
    el('td', { class: row.net > 0 ? 'up' : row.net < 0 ? 'down' : '' }, (row.net > 0 ? '+' : '') + formatChips(row.net))));
  fill($('standings'),
    el('div', { class: 'head' },
      el('h2', {}, t('standings.title')),
      el('button', { class: 'quiet', type: 'button', onclick: () => $('standings').close() }, t('summary.close'))),
    el('div', { class: 'body' },
      el('table', { class: 'nets' },
        el('thead', {}, el('tr', {}, el('th', {}, t('standings.player')),
           el('th', { class: 'chips' }, t('standings.chips')), el('th', {}, t('standings.net')))),
        el('tbody', {}, rows))),
    el('div', { class: 'foot' },
      el('button', { class: 'primary', type: 'button', onclick: () => send({ type: 'new_game' }) }, t('manage.new'))));
}

function showStandings() {
  renderStandings();
  if (!$('standings').open) $('standings').showModal();
}

// Choose how many bots of which kind to seat. The server plays them.
const STYLES = ['rl', 'equity', 'rules', 'calling', 'random'];
let botStyle = 'rl', botCount = 1;

function renderAddBots() {
  const free = Math.max(0, 12 - ((S.state && S.state.seats.length) || 0));
  botCount = Math.max(1, Math.min(botCount, Math.max(1, free)));
  const choices = STYLES.map((style) => el('label', { class: 'style-choice' },
    el('input', { type: 'radio', name: 'bot-style', value: style, checked: style === botStyle,
                  onchange: () => { botStyle = style; } }),
    el('div', {}, el('b', {}, t('style.' + style)), el('span', {}, t('style.' + style + '.about')))));
  const count = el('input', { id: 'bot-count', type: 'number', min: 1, max: Math.max(1, free), step: 1, value: botCount });
  const go = el('button', { class: 'primary', type: 'button', disabled: free === 0 }, t('bots.button', { n: botCount }));
  const readCount = () => {
    botCount = Math.max(1, Math.min(Number(count.value) || 1, Math.max(1, free)));
    go.textContent = t('bots.button', { n: botCount });
  };
  count.addEventListener('input', readCount);
  count.addEventListener('change', () => { readCount(); count.value = botCount; });
  go.addEventListener('click', () => {
    readCount();
    send({ type: 'add_bot', style: botStyle, count: botCount });
    $('bots').close();
  });
  fill($('bots'),
    el('div', { class: 'head' },
      el('h2', {}, t('bots.title')),
      el('button', { class: 'quiet', type: 'button', onclick: () => $('bots').close() }, t('summary.close'))),
    el('div', { class: 'body' },
      el('fieldset', { class: 'styles' }, el('legend', {}, t('bots.style')), choices),
      el('label', { class: 'count-label', for: 'bot-count' }, t('bots.count')),
      el('div', { class: 'count-row' }, count),
      free === 0 ? el('p', { class: 'error' }, t('bots.full')) : null),
    el('div', { class: 'foot' }, go));
}

function showAddBots() {
  renderAddBots();
  $('bots').showModal();
}

// Ask before something that cannot be undone.
// `danger`: the answer is drawn red, for something that cannot be taken back.
function confirmThen(question, yes, then, danger = false) {
  const box = $('confirm');
  fill(box,
    el('p', {}, question),
    el('div', { class: 'foot' },
      el('button', { type: 'button', onclick: () => box.close() }, t('confirm.cancel')),
      el('button', { class: danger ? 'primary danger' : 'primary', type: 'button', onclick: () => { box.close(); then(); } }, yes)));
  box.showModal();
}

function notice(text) {
  $('notice').textContent = text;
  clearTimeout(S.noticeTimer);
  S.noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 5000);
}

// ---------------------------------------------------------------- the screen
// A phone that locks itself cuts the connection, and whoever is not back in
// time loses the hand. So the screen stays on while you play.

const awake = { lock: null, asking: false, retryAt: 0 };

async function keepAwake() {
  const now = Date.now();
  if (S.online && S.state && S.state.stage !== 'waiting') S.played = now;
  const wanted = S.joined && !document.hidden && screenStaysOn(S.state, now, S.played);
  if (!wanted) {
    if (awake.lock) awake.lock.release().catch(() => {});
    awake.lock = null;
    return;
  }
  if (awake.lock || awake.asking || now < awake.retryAt || !navigator.wakeLock) return;
  awake.asking = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    awake.lock = lock;
    // The browser lets go by itself whenever the page is out of sight.
    lock.addEventListener('release', () => { if (awake.lock === lock) awake.lock = null; });
  }
  catch {
    awake.retryAt = now + 30000;   // battery saving, or it wants a touch first
  }
  awake.asking = false;
}

// Some browsers only agree right after a touch or a key.
for (const kind of ['pointerup', 'touchend', 'keydown']) {
  document.addEventListener(kind, () => {
    S.played = Date.now();
    awake.retryAt = 0;
    keepAwake();
  }, { capture: true, passive: true });
}

// Back from a locked screen or another app: the connection may have died
// meanwhile without a word.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  S.heard = S.asked = 0;
  checkConnection();
  keepAwake();
});

// Clocks that run between messages from the server.
function tick() {
  keepAwake();
  for (const [name, bubble] of S.bubbles) {
    if (Date.now() < bubble.until) continue;
    S.bubbles.delete(name);
    for (const say of document.querySelectorAll('.say')) {
      if (say.dataset.name !== name) continue;
      say.classList.add('fade');
      setTimeout(() => say.remove(), 300);
    }
  }
  const timer = document.querySelector('.seat.turn .timer');
  if (timer && S.turnEndsAt) timer.textContent = formatSeconds((S.turnEndsAt - Date.now()) / 1000);
  for (const away of document.querySelectorAll('[data-away-until]')) {
    away.textContent = t('status.away', { n: Math.max(0, Math.ceil((Number(away.dataset.awayUntil) - Date.now()) / 1000)) });
  }
  const voteLeft = document.querySelector('[data-vote-countdown]');
  if (voteLeft && S.voteEndsAt) {
    voteLeft.textContent = t('vote.seconds', { n: Math.max(0, Math.ceil((S.voteEndsAt - Date.now()) / 1000)) });
  }
  const countdown = document.querySelector('[data-countdown]');
  if (countdown && S.nextHandAt) {
    countdown.textContent = t('start.countdown', { n: Math.max(0, Math.ceil((S.nextHandAt - Date.now()) / 1000)) });
  }
}

// ---------------------------------------------------------------- the player's input

$('create-open').addEventListener('click', showCreate);

$('lang').addEventListener('click', () => {
  S.lang = S.lang === 'zh' ? 'en' : 'zh';
  remember(localStorage, 'th.lang', S.lang);
  renderAll();
});

$('summary-button').addEventListener('click', () => {
  renderSummary();
  $('summary').showModal();
});

// With other people at the table these only ask: everyone has to agree.
const together = () => Boolean(S.state && !S.state.solo);

$('end-game').addEventListener('click', () => {
  confirmThen(t(together() ? 'confirm.end.vote' : 'confirm.end'), t('manage.end'), () => send({ type: 'end_game' }));
});

// Between hands of a finished game nothing is lost by starting over: no need to ask.
$('new-game').addEventListener('click', () => {
  if (S.state && S.state.game_over) send({ type: 'new_game' });
  else confirmThen(t(together() ? 'confirm.new.vote' : 'confirm.new'), t('manage.new'), () => send({ type: 'new_game' }));
});

$('leave').addEventListener('click', () => {
  confirmThen(t('confirm.leave'), t('manage.leave'), () => send({ type: 'leave' }));
});

$('close-table').addEventListener('click', () => {
  const tb = S.state && S.state.table;
  if (!tb) return;
  confirmThen(t('confirm.close', { name: tableName(tb.id, tb.name) }), t('manage.close'),
              () => send({ type: 'close_table' }), true);
});

// Clicking the dimmed page around a dialog closes it.
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
}

// A second tap on a button that has just made way for another one ("Deal the
// next hand" for "Fold") was not meant for the new one. Nobody reacts this fast.
$('actions').addEventListener('click', (e) => {
  if (Date.now() - S.facedAt < 250) { e.preventDefault(); e.stopPropagation(); }
}, true);

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || $('game').hidden) return;
  if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
  if (!/^[a-z]$/i.test(e.key)) return;
  const target = document.querySelector(`#actions [data-key="${e.key.toLowerCase()}"]`);
  if (!target) return;
  e.preventDefault();
  if (target instanceof HTMLInputElement) { target.focus(); target.select(); }
  else target.click();
});

new ResizeObserver(() => {
  // The window, or what a vote takes of a phone's screen, has changed.
  // If the table has another shape now, the seats are placed again.
  const ring = $('seats');
  const shape = compact.matches && ring.clientWidth > 0 ? ring.clientHeight / ring.clientWidth : null;
  const changed = (shape == null) !== (S.shape == null) || (shape != null && Math.abs(shape - S.shape) > 0.03);
  if (S.joined && S.state && changed) return renderSeats(S.state);
  fitPlates();
  placeBets();
}).observe($('seats'));

$('name').value = remembered(localStorage, 'th.name') || '';
renderAll();
setInterval(tick, 250);
setInterval(checkConnection, 1000);
window.addEventListener('online', () => { S.heard = S.asked = 0; });   // another network, perhaps: ask now
connect();
