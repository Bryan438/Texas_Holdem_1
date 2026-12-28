// The web client: a page that sits at the table like any other player.
// It talks to thserver over a WebSocket with the same JSON messages the
// terminal client sends as lines (see docs/protocol.md), and
// draws whatever the last "state" message says.

import { cardParts, seatPlaces, raiseSizes, clampRaise, decisionKey, actionAsEvent, actionsByStreet,
         boardOn, formatChips, money, signedMoney, tableNumber, formatSeconds, timeOfDay, toCall, connectionCheck, retryAfter,
         neverArrived, lastMoves, seatLine, isOut, namedAfter, screenStaysOn, cardsOnLeaving, tableKey, withSecret } from './logic.js';
import { translate, hasString, handName, eventPieces, errorText } from './i18n.js';
import { portrait, FACES } from './avatar.js';

const $ = (id) => document.getElementById(id);

// Browser storage may be switched off; the game works without it.
function remembered(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}
function remember(storage, key, value) {
  try { storage.setItem(key, value); } catch { /* play on without it */ }
}

// ...and what was stored there as JSON, if it is there and in order.
function recalled(storage, key, fallback) {
  try { return JSON.parse(remembered(storage, key)) || fallback; } catch { return fallback; }
}

const S = {
  lang: remembered(localStorage, 'th.lang') || ((navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'),
  ws: null,
  online: false,     // the server has said hello on this connection
  wasOnline: false,
  // When we began to connect, last heard from the server, last asked it for a
  // sign of life, and last sent it anything else (ms). `back`: see connectionCheck.
  started: 0, heard: 0, asked: 0, sent: 0, back: false,
  since: 0,          // when it said hello (ms),
  tries: 0, retry: 0,   // how often we have tried again since, and the timer for the next time
  page: '',          // which version of this page the server has
  joined: false,
  wantName: remembered(sessionStorage, 'th.name') || '',   // set: join as soon as connected
  wantTable: Number(remembered(sessionStorage, 'th.table')) || 0,   // ...at this table
  wantOpened: Number(remembered(sessionStorage, 'th.opened')) || 0,   // (when it was opened: another one may get its number)
  wantPassword: remembered(sessionStorage, 'th.pw') || '',
  creating: null,              // a table we asked for: sit down there once it is open
  lobby: null,                 // the last list of tables
  joinError: null,
  state: null,
  // The log and the last hand survive a reload of the tab, like the seat does.
  log: remembered(sessionStorage, 'th.name') ? recalled(sessionStorage, 'th.log', []) : [],
  summary: remembered(sessionStorage, 'th.name') ? recalled(sessionStorage, 'th.summary', null) : null,
  wasOver: false,
  raiseTo: null,
  decision: '',
  box: '',                     // the decision the box under the table was made for ('' = none)
  face: '',                    // which buttons are under the table, and since when (ms)
  facedAt: 0,
  answered: null,              // the decision we answered with one of them (or, for other questions, the state)
  settled: true,               // the first state since "welcome" has come
  pressed: false,              // something was pressed, and the server has not reacted yet;
  cutOff: false,               // ...and then the connection broke off
  saying: [],                  // chat messages of ours that have not shown up yet, oldest first (null: a quick phrase)
  turnEndsAt: 0,
  nextHandAt: 0,
  voteEndsAt: 0,
  noticeTimer: 0,
  side: remembered(sessionStorage, 'th.side') === 'log' ? 'log' : 'chat',   // what the side panel shows
  chat: [],                    // what was said at this table, oldest first
  unread: 0,                   // chat lines come in while the log was showing
  bubbles: new Map(),          // name -> { text, until }: what they just said, over their seat
  myFace: Number(remembered(localStorage, 'th.face')) || 0,   // the portrait chosen (see avatar.js), 0 = the name decides
  drawn: null,                 // the state the table was last drawn from, for motion
  dealing: null,               // { hand, at }: cards of this hand are on their way
  sheet: false,                // on a phone: the log/chat sheet is up
  played: 0,                   // when a hand was last going on, or the page last touched (ms)
};

const t = (key, params) => translate(S.lang, key, params);

// A phone (or a phone on its side): the log and chat are a sheet that slides
// up when asked for, instead of a column beside the table. Same test as the CSS.
const compact = window.matchMedia('(max-width: 960px), (max-height: 540px)');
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

// A picture out of the sheet at the top of index.html.
const SVG = 'http://www.w3.org/2000/svg';
function pic(id) {
  const svg = document.createElementNS(SVG, 'svg'), use = document.createElementNS(SVG, 'use');
  svg.setAttribute('class', id);
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}

// A player's portrait (see avatar.js): of a seat, of whoever wrote a message, or
// { face } alone. It joins the sheet the first time it is needed: its markup is
// made of our own numbers and colours, not of the name.
const faces = new Map();
function faceEl({ name = '', bot = false, face = 0 }, ...marks) {
  const key = [bot, face, name].join();
  if (!faces.has(key)) {
    const { id, markup } = portrait({ name, bot, face });
    if (!$(id)) $('pictures').insertAdjacentHTML('beforeend', markup);
    faces.set(key, id);
  }
  return el('span', bot ? { class: 'face', role: 'img', 'aria-label': t('bot.tag'), title: t('bot.tag') } : { class: 'face' },
            pic(faces.get(key)), ...marks);
}

// A card: face up, 'back' for face down, or 'slot' for the place of one to come.
// It is the same card everywhere; where it lies sets its size (see .card). The
// ones on the board (`large`) show their suit a second time.
function cardEl(code, large = false) {
  const parts = cardParts(code);
  if (!parts) return el('div', { class: 'card ' + (code === 'back' ? 'back' : 'slot') });
  return el('div', { class: 'card' + (parts.red ? ' red' : ''), role: 'img', 'aria-label': parts.rank + parts.suit },
            el('span', { class: 'rank' }, parts.rank), el('span', { class: 'suit ' + code[1] }),
            large ? el('span', { class: 'big suit ' + code[1] }) : null);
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
  S.back = false;
  ws.onopen = () => { if (S.ws === ws) S.heard = Date.now(); };
  ws.onmessage = (message) => {
    if (S.ws !== ws) return;   // given up on: a newer connection is in charge
    S.heard = Date.now();
    S.back = S.pressed = false;
    let data;
    try { data = JSON.parse(message.data); } catch { return; }
    if (data && typeof data === 'object') onMessage(data);
  };
  ws.onclose = () => lostConnection(ws);
}

// The seat is kept: rejoining with the token takes it back.
function lostConnection(ws) {
  if (S.ws !== ws) return;
  S.ws = null;
  if (S.online && Date.now() - S.since >= 10000) S.tries = 0;    // not one that breaks off again and again
  S.online = false;
  S.creating = null;           // whether that table was opened, nobody will tell us
  S.cutOff = S.cutOff || S.pressed;
  S.pressed = false;
  renderConnection();
  S.retry = setTimeout(connect, retryAfter(S.tries++));
}

function giveUpOn(ws) {
  lostConnection(ws);
  ws.close();
}

// The browser may take minutes to notice that a connection is dead. Ask the
// server for the list of tables when it has been quiet; no answer, no connection.
function checkConnection() {
  const ws = S.ws;
  if (!ws) return;
  const verdict = connectionCheck({ now: Date.now(), open: ws.readyState === WebSocket.OPEN,
                                    started: S.started, heard: S.heard, asked: S.asked, sent: S.sent, back: S.back });
  if (verdict === 'ask') askForLife(ws);
  else if (verdict === 'lost') giveUpOn(ws);
}

function askForLife(ws) {
  S.asked = Date.now();
  ws.send(JSON.stringify({ type: 'list_tables' }));
}

// Back from a locked screen or another app, or on another network: the
// connection may have died meanwhile without a word. Find out now.
function tryNow() {
  S.tries = 0;
  if (!S.ws) {
    clearTimeout(S.retry);
    connect();
    return;
  }
  S.back = true;
  if (S.ws.readyState === WebSocket.OPEN) askForLife(S.ws);
  checkConnection();
}

// False when there is no connection to send it on.
function send(message) {
  if (!S.online || S.ws.readyState !== WebSocket.OPEN) return false;
  S.ws.send(JSON.stringify(message));
  S.sent = Date.now();
  return true;
}

// What somebody has pressed. If it goes nowhere, they must hear of it.
function press(message) {
  if (!send(message)) {
    notice(t('conn.not_sent'));
    return false;
  }
  S.pressed = true;
  return true;
}

// The site has been updated since this page was loaded: get the new one. The
// server has started again for that, so there is no table to lose.
function loadAgain() {
  const ws = S.ws, name = $('name').value.trim();
  S.ws = null;
  S.online = false;
  ws.close();
  if (name) remember(localStorage, 'th.name', name);
  location.reload();
}

// A seat's token is per table: the same name can sit at another table.
const tokenKey = (table, name) => `th.token.${location.host}.${table}.${name}`;

// The secrets of the tables opened from this browser (see withSecret). They are
// looked up each time: another tab may have opened one.
const SECRETS = `th.tables.${location.host}`;
const tableSecrets = () => recalled(localStorage, SECRETS, {});

// A number this browser made up once. It tells the table nothing but that it is
// the same one: whoever was sent away cannot come back with another name.
function deviceId() {
  const known = remembered(localStorage, 'th.device');
  if (known) return known;
  const made = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  remember(localStorage, 'th.device', made);
  return made;
}

function sendJoin() {
  const message = { type: 'join', name: S.wantName, table: S.wantTable, face: S.myFace, device: deviceId() };
  const token = remembered(localStorage, tokenKey(S.wantTable, S.wantName));
  const key = tableSecrets()[tableKey(S.wantTable, S.wantOpened)];
  if (token) message.token = token;
  if (S.wantOpened) message.opened = S.wantOpened;    // that very table, not another one with its number
  if (key) message.key = key;                         // we opened it: nobody can keep us out
  if (S.wantPassword) message.password = S.wantPassword;
  send(message);
}

// Back in the lobby: a reload must not sit down again.
function forgetTable() {
  S.joined = false;
  S.state = null;
  S.wantTable = 0;
  S.wantOpened = 0;
  S.wantPassword = '';
  S.decision = S.box = '';
  S.answered = null;
  S.cutOff = false;
  S.saying = [];
  for (const key of ['th.name', 'th.table', 'th.opened', 'th.pw']) {
    try { sessionStorage.removeItem(key); } catch { /* nothing to forget */ }
  }
}

function onMessage(m) {
  if (m.type === 'hello') {
    if (S.page && m.page && m.page !== S.page) return loadAgain();
    S.page = m.page || S.page;
    S.online = true;
    S.wasOnline = true;
    S.since = Date.now();
    renderConnection();
    // Back after a dropped connection (or a reload): take the seat again. Until
    // the table says welcome, an error means the seat is gone (the table
    // closed, the server restarted): back to the lobby.
    if (S.wantName && S.wantTable) {
      S.rejoining = true;
      sendJoin();
    }
  }
  else if (m.type === 'welcome') {
    S.rejoining = false;
    S.joined = true;
    S.settled = false;
    S.joinError = null;
    S.wantName = m.name;
    $('name').value = m.name;    // as the server writes it: without what nobody can see
    remember(localStorage, tokenKey(S.wantTable, m.name), m.token);
    remember(localStorage, 'th.name', m.name);
    // A reload of this tab sits down at the same table again.
    remember(sessionStorage, 'th.name', m.name);
    remember(sessionStorage, 'th.table', String(S.wantTable));
    remember(sessionStorage, 'th.opened', String(S.wantOpened));
    remember(sessionStorage, 'th.pw', S.wantPassword);
    for (const id of ['create', 'password']) if ($(id).open) $(id).close();
  }
  else if (m.type === 'state') {
    const first = !S.state;      // since we sat down
    S.state = m;
    S.turnEndsAt = m.turn_time_left == null ? 0 : Date.now() + m.turn_time_left * 1000;
    S.nextHandAt = m.next_hand_in == null ? 0 : Date.now() + m.next_hand_in * 1000;
    S.voteEndsAt = m.vote ? Date.now() + m.vote.seconds_left * 1000 : 0;
    const decision = decisionKey(m);
    if (!S.settled) {
      // Back after an interruption. Is the table still waiting for what we pressed last?
      if (decision && S.answered === decision) notice(t('conn.press_lost'));
      else if (S.cutOff && typeof S.answered !== 'string') notice(t('conn.press_unsure'));
      S.settled = true;
      S.cutOff = false;
      S.answered = null;
    }
    if (decision !== S.decision) {
      S.decision = decision;
      S.answered = null;
      // "Fold anyway?" was about the turn that is over now.
      if ($('confirm').open && $('confirm').dataset.decision != null) $('confirm').close();
      const sizes = raiseSizes(m);
      S.raiseTo = sizes ? sizes.min : null;
    }
    if (first) {
      renderScreen();
      showSide(S.side);          // filled out of sight: now it can go to its last line
    }
    else renderGame();
    // The moment the game ends, show how it went.
    if (m.game_over && !S.wasOver) showStandings();
    if (!m.game_over && $('standings').open) $('standings').close();
    S.wasOver = Boolean(m.game_over);
  }
  else if (m.type === 'chat_history') {
    // Sent on every (re)join: it replaces what this page had.
    const before = S.chat;
    S.chat = Array.isArray(m.messages) ? m.messages : [];
    unsaid(neverArrived(S.saying.filter(Boolean), before, S.chat, S.wantName));
    S.saying = [];
    S.unread = 0;
    renderChat();
  }
  else if (m.type === 'chat') {
    S.chat.push(m);
    if (S.chat.length > 200) S.chat.splice(0, S.chat.length - 200);
    if (m.name === myOwnName()) S.saying.shift();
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
    if (m.kind === 'unkicked') notice(eventPieces(S.lang, m).join(''));    // nothing else shows it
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
    S.drawn = null;
    S.chat = [];
    S.unread = 0;
    S.bubbles.clear();
    closeSheet();
    closeMenu();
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
    if (m.key) remember(localStorage, SECRETS, JSON.stringify(withSecret(tableSecrets(), (S.lobby && S.lobby.tables) || [], m)));
    // We asked for it: sit down there, as its host.
    if (S.creating) {
      const password = S.creating.password;
      S.creating = null;
      sitAt({ id: m.table, opened: m.opened }, password);
    }
  }
  else if (m.type === 'error' && m.code === (S.joined ? 'already_seated' : 'join_first')) {
    // The logo or "Sit down" pressed twice, or a button just as we got up: the
    // second time came too late, and there is nothing to say about it.
  }
  else if (m.type === 'error') {
    if (!S.joined || S.rejoining) {
      S.rejoining = false;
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
      if (m.code === 'chat_fast') unsaid([S.saying.shift()]);
      else if (m.code === 'muted') S.saying.shift();
      notice(errorText(S.lang, m));
    }
  }
}

// ---------------------------------------------------------------- drawing

// Said only when it is not as it should be.
function renderConnection() {
  const conn = $('conn');
  conn.className = 'conn ' + (S.wasOnline ? 'offline' : '');
  conn.hidden = S.online;
  conn.textContent = S.online ? '' : t(S.wasOnline ? 'conn.offline' : 'conn.connecting');
  document.body.classList.toggle('offline', S.wasOnline && !S.online);
}

function label(id, words) {
  $(id).setAttribute('aria-label', words);
  $(id).title = words;
}

// Everything whose words depend only on the language.
function renderStatic() {
  document.documentElement.lang = S.lang === 'zh' ? 'zh-CN' : 'en';
  $('title').textContent = t('title');
  label('lang', t('lang.switch') + ' · ' + t('lang.switch.label'));
  label('more', t('more.label'));
  label('side-open', t('sheet.open'));
  label('side-close', t('sheet.close'));
  label('chat-send', t('chat.send'));
  $('lobby-title').textContent = t('lobby.title');
  $('join-label').textContent = t('join.name');
  $('my-face-label').textContent = t('face.change');
  $('create-open-label').textContent = t('create.open');
  $('join-hint').textContent = t('lobby.hint');
  $('tab-chat-label').textContent = t('tab.chat');
  $('tab-log').textContent = t('tab.log');
  $('summary-button').textContent = t('summary.button');
  $('summary-button').hidden = !S.summary;
  renderPhrases();
  renderConnection();
}

// A table comes on screen with its first state, not with "welcome": between the
// two there would only be the table we were at before.
function renderScreen() {
  const seated = Boolean(S.joined && S.state);
  $('join').hidden = seated;
  $('game').hidden = !seated;
  // At a table the page is one screen that does not scroll.
  document.body.classList.toggle('seated', seated);
  // The logo leads back from a table; in the lobby it is only a picture.
  $('home').disabled = !seated;
  $('home').setAttribute('aria-hidden', String(!seated));
  label('home', seated ? t('home') : '');
  for (const id of ['side-open', 'more', 'table-menu', 'blinds']) $(id).hidden = !seated;
  if (!seated) {
    $('vote').hidden = true;
    document.title = t('title');
  }
  $('join-error').textContent = !S.joinError ? '' : S.joinError.text || errorText(S.lang, S.joinError);
  if (seated) renderGame();
  else renderLobby();
}

// ---------------------------------------------------------------- the lobby

// The main table keeps the server's default name in English; the page words it.
const tableName = (id, name) => (id === 1 && name === 'Main table' ? t('table.main.name') : name);

function renderLobby() {
  const tables = (S.lobby && S.lobby.tables) || [];
  const secrets = tableSecrets(), mine = (tb) => Boolean(secrets[tableKey(tb.id, tb.opened)]);
  const some = tables.some(mine);
  if (tables.length === 0) {
    fill($('tables'), el('li', { class: 'hint' }, t('lobby.empty')));
  }
  else {
    fill($('tables'), tables.map((tb) => el('li', { class: 'table-row' },
      el('div', { class: 'number' }, pic('i-table'), tableNumber(tb.id)),
      el('div', { class: 'tinfo' },
        el('div', { class: 'tname' }, tableName(tb.id, tb.name),
           tb.main && tableName(tb.id, tb.name) === tb.name && el('span', { class: 'tag' }, t('table.main')),
           tb.private && el('span', { class: 'tag' }, pic('i-lock'), t('table.private')),
           tb.playing && el('span', { class: 'tag playing' }, t('table.playing'))),
        el('div', { class: 'tmeta' }, [
          t('table.blinds', { sb: tb.blinds[0], bb: tb.blinds[1] }),
          t('table.chips', { n: formatChips(tb.chips) }),
          t('table.people' + (tb.bots > 1 ? '.bots' : tb.bots > 0 ? '.bot' : ''), { n: tb.people, bots: tb.bots, max: tb.max }),
          tb.host ? t('table.host', { name: tb.host }) : null,
        ].filter(Boolean).map((words, i, all) => [i > 0 ? ' ' : null, el('span', {}, words + (i < all.length - 1 ? '\u00a0·' : ''))]).flat())),
      el('button', { class: 'primary', type: 'button', disabled: tb.seats >= tb.max,
                     onclick: () => enterTable(tb) }, t('table.enter')),
      // Behind a table opened from here, what can be done with it. The others
      // keep the place free, so that the buttons stand in line.
      mine(tb) ? el('button', { class: 'tool', type: 'button', 'data-table': tableKey(tb.id, tb.opened), 'aria-haspopup': 'menu',
                                'aria-label': t('options.label', { name: tb.name }), title: t('options.label', { name: tb.name }),
                                onclick: toggles((button) => openTableOptions(tb, button)) }, pic('i-more'))
        : some && el('span', { class: 'tool' }))));
  }
  // Those are new rows: an open menu goes to the new one of its table, or goes away with it.
  const menu = $('menu'), row = menu && [...$('tables').querySelectorAll('[data-table]')].find((b) => b.dataset.table === menu.openedBy.dataset.table);
  if (row) placeMenu(menu, row);
  else if (menu) closeMenu();
  $('create-open').disabled = Boolean(S.lobby && !S.lobby.can_create);
  renderMyFace();
}

// The portrait beside the name: what the others will see. Until one is chosen
// it is the one that goes with the name in the box.
function renderMyFace() {
  fill($('my-face-picture'), faceEl({ name: $('name').value.trim() || '?', face: S.myFace }));
}

// All there is to choose from: one press takes it.
function showFaces() {
  const box = $('faces');
  const choose = (face) => {
    S.myFace = face;
    remember(localStorage, 'th.face', String(face));
    renderMyFace();
    box.close();
  };
  fill(box,
    el('div', { class: 'head' }, el('h2', {}, t('face.title')), closeButton(() => box.close())),
    el('div', { class: 'body faces' }, Array.from({ length: FACES }, (_, i) => el('button', {
      type: 'button', 'aria-label': t('face.number', { n: i + 1 }), 'aria-pressed': String(S.myFace === i + 1),
      onclick: () => choose(i + 1) }, faceEl({ face: i + 1 })))),
    S.myFace > 0 && el('div', { class: 'foot' }, el('button', { type: 'button', onclick: () => choose(0) }, t('face.auto'))));
  box.showModal();
  const mine = box.querySelector('[aria-pressed="true"]');
  if (mine) mine.focus();
}

// Closing a table from the list. Whoever opened it may do that at any time, so
// they are told who is at it; what is on the list may have changed meanwhile.
function openTableOptions(tb, anchor) {
  const key = tableKey(tb.id, tb.opened);
  const ask = () => {
    const now = S.lobby.tables.find((other) => tableKey(other.id, other.opened) === key);
    if (!now) return;
    confirmThen(t('confirm.delete' + (now.people > 1 ? '.many' : now.people > 0 ? '.one' : ''), { name: now.name, n: now.people }),
                t('manage.close'), () => press({ type: 'close_table', table: now.id, key: tableSecrets()[key] }), true, t('confirm.no'));
  };
  showMenu(t('options.label', { name: tb.name }), anchor, menuItem(t('manage.close'), ask, true));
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
  else sitAt(tb, '');
}

function sitAt({ id, opened }, password) {
  S.joinError = null;
  S.wantName = myName() || S.wantName;
  S.wantTable = id;
  S.wantOpened = opened || 0;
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

// The × at the top of a dialog.
const closeButton = (run) => el('button', { class: 'tool', type: 'button', 'aria-label': t('summary.close'), title: t('summary.close'), onclick: run }, pic('i-close'));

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
    sitAt(tb, input.value);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  fill(box,
    el('div', { class: 'head' },
      el('h2', {}, t('password.title', { name: tableName(tb.id, tb.name) })),
      closeButton(() => box.close())),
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
      closeButton(() => box.close())),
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
  if (st.table) {
    $('table-number').textContent = tableNumber(st.table.id);
    label('table-menu', t('table.menu', { n: tableNumber(st.table.id), name: tableName(st.table.id, st.table.name) }));
  }
  $('table-menu').hidden = !st.table;
  $('blinds').title = t('blinds.label', { sb: st.blinds[0], bb: st.blinds[1] });
  $('blinds-words').textContent = `${st.blinds[0]} / ${st.blinds[1]}`;
  $('present-words').textContent = t('present', { n: st.seats.filter((s) => !['disconnected', 'left'].includes(s.status)).length });
  // A new state (not the same one drawn again, say in another language):
  // what changed since the last one is shown moving.
  const fresh = st !== S.drawn;
  const before = fresh ? chipsBefore() : null;
  renderVote(st);
  renderChatControls(st);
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
  const count = st.seats.length;
  const places = seatPlaces(st.you, count, compact.matches);
  // The more players, the smaller their plates.
  $('table').classList.toggle('many', count > 7 && count <= 10);
  $('table').classList.toggle('full', count > 10);
  fill($('seats'), st.seats.map((seat) => {
    const { side, at, chips } = places[seat.seat];
    const mine = seat.seat === st.you;
    const out = isOut(seat);
    const holding = live && (seat.status === 'active' || seat.status === 'allin' || seat.in_hand);
    const cards = seat.cards ? seat.cards.map((code) => cardEl(code)) : holding ? [cardEl('back'), cardEl('back')] : [];
    const dealt = st.hand > 0 && st.dealer === seat.seat;
    const classes = ['seat', side, chips, mine && 'me', dealt && 'dealt', st.turn === seat.seat && 'turn',
                     winners.includes(seat.seat) && 'winner', out && 'out', seat.status === 'folded' && 'folded'];

    // The host may send anyone else away: a bot with its ×, a person from a menu
    // (which mutes them in the chat, too). Both ask first: on a phone the × is
    // small, and right beside what else there is to press.
    const hosting = st.host === st.you && !mine && seat.status !== 'left';
    const remove = !hosting ? null
      : seat.bot ? el('button', { class: 'remove', type: 'button', title: t('kick.label', { name: seat.name }),
                                  'aria-label': t('kick.label', { name: seat.name }), onclick: () => askToRemove(seat) }, pic('i-close'))
      : el('button', { class: 'remove more', type: 'button', title: t('options.label', { name: seat.name }),
                       'aria-label': t('options.label', { name: seat.name }), 'aria-haspopup': 'menu',
                       onclick: toggles((button) => openSeatMenu(seat.name, button)) }, pic('i-more'));
    const marks = [
      st.host === seat.seat && el('i', { class: 'mark', title: t('badge.host.label') }, pic('i-star')),
      seat.muted && el('i', { class: 'mark muted', title: t('muted.tag') }, pic('i-muted')),
    ];
    return el('div', { class: classes.filter(Boolean).join(' '), 'data-seat': seat.seat, style: mine ? null : `--at:${at}%` },
      dealt && el('div', { class: 'dealer', title: t('badge.dealer.label') },
                  el('span', { class: 'whole' }, t('badge.dealer.label')), el('span', { class: 'short' }, t('badge.dealer'))),
      lineEl(st, seat, moves.get(seat.name)),
      el('div', { class: 'cards' + (seat.cards ? ' open' : '') }, cards),
      el('div', { class: 'plate' },
        faceEl(seat, marks),
        el('div', { class: 'name', title: seat.name }, mine ? t('you') : seat.name),
        el('div', { class: 'stack' + (seat.stack >= 10000 ? ' long' : '') }, el('i', {}, '$'), formatChips(seat.stack))),
      seat.bet > 0 && betEl(seat.bet, { 'data-seat': seat.seat }),
      remove,
      bubbleEl(seat.name));
  }));
  shrinkWords();
}

// Chips, and how much they are worth.
const betEl = (amount, attrs) => el('div', { class: 'bet' + (amount >= 1000 ? ' long' : ''), ...attrs }, pic('i-chip'), money(amount));

// A name or a sum too long for its plate, or words too long for their tab, are
// written smaller. What does not fit even then is cut off, with dots. Letters
// do not shrink quite in proportion, so it is measured again after each go.
function shrinkWords() {
  let words = [...document.querySelectorAll('#seats :is(.name, .stack, .line)')];
  for (let go = 0; go < 4 && words.length > 0; go++) {
    const fits = words.map((node) => {
      const beside = 2 * parseFloat(getComputedStyle(node).paddingLeft);
      return node.scrollWidth > node.clientWidth ? (node.clientWidth - beside - 0.5) / (node.scrollWidth - beside) : 1;
    });
    words = words.filter((node, i) => {
      if (fits[i] === 1) return false;
      const size = fits[i] * (parseFloat(node.style.getPropertyValue('--shrink')) || 1);
      node.style.setProperty('--shrink', Math.max(0.68, size).toFixed(3));
      node.classList.toggle('cut', size < 0.68);
      return size >= 0.68;
    });
  }
}

// What the player just did, or how things stand with them (see seatLine); with
// a clock while it is their turn or while a lost connection may still come back.
function lineEl(st, seat, move) {
  const said = seatLine(st, seat, move);
  if (!said) return null;
  const { key, style, n, hand } = said;
  if (key === 'status.away') {
    return el('div', { class: 'line away', 'data-away-until': Date.now() + n * 1000 }, t(key, { n }));
  }
  if (style === 'won') {
    return el('div', { class: 'line won' }, el('b', {}, '+' + money(n)), hand && el('span', { class: 'with' }, ' · ' + handName(S.lang, hand)));
  }
  return el('div', { class: 'line ' + style },
    el('span', { class: 'words' }, t(key, { hand: handName(S.lang, hand) })),
    // How much: on a wide screen the chips on the felt say it.
    n > 0 ? el('b', { class: 'bet-too' }, ' ' + money(n)) : null,
    style === 'turn' && S.turnEndsAt ? [el('span', { class: 'dot' }, ' · '), el('span', { class: 'timer' })] : null);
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

// Where the chips lie before a redraw: each bet on the felt (none on a phone,
// where the plate says how much), and the pot.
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
  const ghost = el('div', { class: 'bet flying', style: `left:${from.x}px;top:${from.y}px` }, pic('i-chip'), words);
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
      { transform: `translate(${from.x - at.x}px, ${from.y - at.y}px) scale(0.6)`, opacity: 0 },
      { transform: 'none', opacity: 1 },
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
        flyChips(at, to, money(bet));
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
      if (node) flyChips(from, middleOf(node.querySelector('.plate') || node), money(r.amount), gathered ? 420 : 150);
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
  const answer = (agree) => press({ type: 'vote', agree });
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
  // Several winners: a short line each, their plates say with what.
  const short = results.length > 1;
  const above = st.game_over ? [el('div', { class: 'over' }, t('over.title'))]
    : live ? [el('div', { class: 'stage' }, t('stage.' + st.stage)),
              el('div', { class: 'pot' }, el('span', {}, t('pot')), el('b', {}, money(st.pot)))]
    : results.length > 0 ? [el('div', { class: 'result' }, results.map((r) => el('div', {},
        t(r.hand && !short ? 'result.win.hand' : 'result.win',
          { name: r.name, n: money(r.amount), hand: handName(S.lang, r.hand) }))))]
    : [el('div', { class: 'stage' }, t('stage.waiting'))];
  // The places for the five cards are always there, and what is written about
  // the hand stands on them, so that nothing moves when a hand begins or ends.
  fill($('center'), el('div', { class: 'above' }, above),
       el('div', { class: 'board' }, [0, 1, 2, 3, 4].map((i) => cardEl(st.board[i] || 'slot', true))));
  // Three lines are written smaller; if that is not enough, the winners are only counted.
  const result = $('center').querySelector('.result');
  const lines = () => Math.round(result.offsetHeight / parseFloat(getComputedStyle(result).lineHeight));
  if (result && lines() > 2) result.classList.add('long');
  if (result && short && lines() > 3) fill($('center').querySelector('.above'), el('div', { class: 'result' }, t('result.many', { n: results.length })));
}

// The box under the table. It is always the same size, so that nothing jumps
// from one turn to the next: what you decide with stays in its place, dimmed
// while the others act. When there is something else to say or press, that
// takes its place, and its room.
function renderActions(st) {
  const instead = otherActions(st);
  // Somebody sat down, dropped out or came back while you decide: that changes
  // nothing here. The buttons stay, and with them the amount you are typing or
  // dragging, and the phone's keyboard.
  const box = !instead && st.actions ? S.lang + decisionKey(st) : '';
  if (!box || box !== S.box) {
    const decision = decisionEl(instead ? { ...st, actions: null } : st);
    decision.classList.toggle('room', Boolean(instead));
    fill($('actions'), decision, instead ? el('div', { class: 'now' }, instead) : null);
  }
  S.box = box;
  for (const button of $('actions').querySelectorAll('.buttons button')) fitWords(button);
  // Other buttons in the same place: see the listener on #actions.
  const face = instead ? $('actions').lastChild.textContent : decisionKey(st);
  if (face !== S.face) S.facedAt = Date.now();
  S.face = face;
}

// What a button under the table sends: once, however often it is pressed before
// the server has answered. A second "Check" would count for the next card.
function sendOnce(message) {
  const question = decisionKey(S.state) || S.state;
  if (S.answered !== question && press(message)) S.answered = question;
}

// Over the buttons: whose turn it is, what it costs to stay in, and what your
// cards make with the board.
function turnLine(st, words) {
  const me = st.seats[st.you];
  const owed = toCall(st);
  return el('div', { class: 'status-line' },
    words ? el('span', { class: 'words' }, words) : null,
    owed > 0 ? el('span', { class: 'to-call' }, t('turn.call', { n: money(owed) }))
             : st.actions ? el('span', {}, t('turn.free')) : null,
    st.your_hand && me && me.cards
      ? el('span', { class: 'made' }, el('span', { class: 'label' }, t('your.hand') + ' '), handName(S.lang, st.your_hand)) : null);
}

// Whom everyone is waiting for. Nothing on your own turn: your plate says so.
function turnWords(st) {
  const who = st.seats[st.turn];
  return st.actions ? '' : who ? t('turn.other', { name: who.name }) : t('turn.none');
}

const statusLine = (words, attrs) => el('div', { class: 'status-line', ...attrs }, el('span', { class: 'words' }, words));

// What there is to say and press for someone who has no part in a hand.
// Null for a player in the hand that is going on.
function otherActions(st) {
  const me = st.seats[st.you];
  if (st.game_over) {
    return [statusLine(t('over.line')), el('div', { class: 'buttons' },
      el('button', { class: 'primary', type: 'button', onclick: () => sendOnce({ type: 'new_game' }) }, t('manage.new')),
      el('button', { class: 'outline', type: 'button', onclick: showStandings }, t('over.show')))];
  }

  // Ran out of time twice: not dealt in until they say they are here.
  if (me && me.idle) {
    return [statusLine(t('idle.line')), el('div', { class: 'buttons' },
      el('button', { class: 'primary', type: 'button', onclick: () => sendOnce({ type: 'back' }) }, t('idle.back')))];
  }

  // Out of chips: buy in again (it counts against you in the results).
  const busted = me && me.stack === 0 && !(st.stage !== 'waiting' && ['active', 'allin'].includes(me.status));
  const rebuy = busted
    ? el('button', { class: 'primary', type: 'button', onclick: () => sendOnce({ type: 'rebuy' }) },
         t('rebuy', { n: money(st.starting_chips || 0) }))
    : null;

  if (st.stage === 'waiting') {
    const ready = st.seats.filter((seat) => seat.status === 'ready').length;
    // Only the host deals and adds bots (anyone, when there is no host, or
    // when the host does not respond: whoever does it is the host then).
    const absent = Boolean(st.host_idle) && st.host !== st.you;
    const leads = st.host == null || st.host < 0 || st.host === st.you || absent;
    const host = st.seats[st.host];
    const line = st.next_hand_in != null ? statusLine('', { 'data-countdown': true })
               : statusLine(busted ? t('start.busted')
                            : absent && host ? t('start.host.idle', { name: host.name })
                            : ready < 2 ? t('start.need')
                            : !leads && host ? t('start.host', { name: host.name })
                            : t('start.ready'));
    return [line, el('div', { class: 'buttons' },
      rebuy,
      leads ? el('button', { class: rebuy ? 'outline' : 'primary', type: 'button', disabled: ready < 2, onclick: () => sendOnce({ type: 'start' }) },
                 t(st.hand > 0 ? 'start.next' : 'start')) : null,
      // Alone at the table, adding a bot is the next step: that button leads then.
      leads ? el('button', { class: ready < 2 && !rebuy ? 'primary' : 'outline', type: 'button', onclick: showAddBots }, t('bots.add')) : null)];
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
  const words = (text) => el('span', { class: 'words' }, text);
  const key = (what, letter) => t('key.hint', { what, key: letter });

  // Nobody gives up a hand by mistake that they can stay in for nothing.
  const giveUp = () => {
    if (!a.check) return act('fold');
    const asked = S.decision;
    confirmThen(t('confirm.fold'), t('action.fold'), () => { if (S.decision === asked) act('fold'); }, false, t('confirm.fold.no'));
    $('confirm').dataset.decision = asked;     // gone with the turn: see onMessage
  };
  const fold = el('button', { class: 'fold', type: 'button', 'data-key': 'f', disabled: !a, onclick: giveUp,
                              title: key(t('action.fold'), 'F') }, pic('i-fold'), words(t('action.fold')));
  const allIn = Boolean(a) && !a.check && a.call >= me.stack;     // long words, and no raise to press: its room too
  const stays = !a ? t(toCall(st) > 0 ? 'action.call.plain' : 'action.check')
              : a.check ? t('action.check')
              : t(allIn ? 'action.call.allin' : 'action.call', { n: money(a.call) });
  const stay = el('button', { class: 'outline' + (allIn ? ' wide' : ''), type: 'button', 'data-key': 'c', disabled: !a,
                              onclick: () => act(a.check ? 'check' : 'call'), title: key(stays, 'C') }, pic('i-check'), words(stays));
  const raiseWords = words(t(opening ? 'bet.label' : 'action.raise.plain'));
  const raise = el('button', { class: 'primary', type: 'button', disabled: !sizes,
                               onclick: () => act('raise', S.raiseTo) }, pic('i-bet'), raiseWords);

  const { min, max, half, pot } = sizes || { min: 0, max: 0, half: 0, pot: 0 };
  const label = t(opening ? 'bet.label' : 'raise.label');
  const slider = el('input', { type: 'range', min, max, step: 1, value: min, disabled: !sizes, 'aria-label': label });
  const number = el('input', { type: 'number', inputmode: 'numeric', min, max, step: 1, disabled: !sizes, 'data-key': 'r',
                               'aria-label': label, title: key(label, 'R') });
  const presets = [['preset.half', half], ['preset.pot', pot], ['preset.max', max]].map(([name, size]) =>
    ({ size, button: el('button', { class: 'preset', type: 'button', disabled: !sizes, onclick: () => set(size, null) }, t(name)) }));
  // One big blind more or less at a time
  const blind = st.blinds[1];
  const step = (by, name, ...pics) => el('button', { class: 'step ' + name, type: 'button', disabled: !sizes, tabindex: -1,
    'aria-label': t('step.' + name, { n: money(blind) }), title: t('step.' + name, { n: money(blind) }),
    onclick: () => set(S.raiseTo + by, null) }, ...pics.map(pic));
  const less = step(-blind, 'less', 'i-down', 'i-minus'), more = step(blind, 'more', 'i-up', 'i-plus');

  // The whole box is there to type in, not only the figures.
  const box = el('div', { class: 'box', onclick: (e) => { if (!e.target.closest('button')) number.focus(); } },
                 less, el('span', { class: 'unit' }, '$'), number, more);
  const digits = () => box.style.setProperty('--digits', Math.max(1, number.value.length));

  const set = (value, from) => {
    S.raiseTo = clampRaise(value, sizes);
    if (from !== slider) slider.value = S.raiseTo;
    if (from !== number) number.value = S.raiseTo;
    digits();
    raiseWords.textContent = t(S.raiseTo >= max ? 'action.allin' : opening ? 'action.bet' : 'action.raise', { n: money(S.raiseTo) });
    if (raise.isConnected) fitWords(raise);
    const share = max > min ? (S.raiseTo - min) / (max - min) : 1;
    slider.style.setProperty('--filled', (share * 100).toFixed(1) + '%');
    const chosen = presets.find((p) => p.size === S.raiseTo);
    for (const p of presets) p.button.classList.toggle('on', p === chosen);
    less.disabled = S.raiseTo <= min;
    more.disabled = S.raiseTo >= max;
  };
  if (sizes) {
    set(S.raiseTo, null);
    slider.addEventListener('input', () => set(slider.value, slider));
    // While typing, a half-written number is left alone; it is checked on leaving the box.
    number.addEventListener('input', () => {
      const typed = Number(number.value);
      digits();
      if (Number.isInteger(typed) && typed >= min && typed <= max) set(typed, number);
    });
    number.addEventListener('change', () => set(number.value, null));
    number.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { set(number.value, null); act('raise', S.raiseTo); }
    });
  }
  else number.value = '';

  return el('div', { class: 'decision' },
    turnLine(st, turnWords(st)),
    el('div', { class: 'buttons' }, fold, stay, raise),
    el('div', { class: 'amount' },
      box, presets.map((p) => p.button), slider));
}

// Words too long for a button are written smaller, or without its picture (see
// the four steps in style.css).
function fitWords(button) {
  delete button.dataset.fit;
  const inside = document.createRange(), style = getComputedStyle(button);
  inside.selectNodeContents(button);
  const tooLong = () => inside.getBoundingClientRect().width > button.clientWidth - 2 * parseFloat(style.paddingLeft) + 0.5;
  for (let step = 1; step <= 4 && tooLong(); step++) button.dataset.fit = step;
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

const PHRASES = ['good_luck', 'nice_hand', 'well_played', 'gg'];     // the server knows a few more

const myOwnName = () => (S.state && S.state.seats[S.state.you] ? S.state.seats[S.state.you].name : S.wantName);

// A quick phrase in the reader's language; anything else as it was typed.
const chatWords = (m) => (m.phrase && hasString('en', 'phrase.' + m.phrase) ? t('phrase.' + m.phrase) : String(m.text || ''));

// The side panel shows the chat or the log; the chat tab counts what came in unseen.
function renderSide() {
  const chat = S.side === 'chat';
  if (chatInSight()) S.unread = 0;
  $('log-panel').hidden = chat;
  $('chat').hidden = !chat;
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

// Others on the left with their portrait, name and the time; your own lines on
// the right, in black. Lines one right after another share all that.
function renderChat() {
  const box = $('chat-lines');
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const me = myOwnName();
  if (S.chat.length === 0) {
    fill(box, el('li', { class: 'empty' }, t('chat.empty')));
  }
  else {
    fill(box, S.chat.map((m, i) => {
      const mine = m.name === me, when = timeOfDay(m.at), before = S.chat[i - 1];
      const run = Boolean(before) && before.name === m.name && timeOfDay(before.at) === when;
      const from = [mine ? null : m.name, when].filter(Boolean).join(' • ');
      return el('li', { class: 'msg' + (mine ? ' mine' : '') + (run ? ' run' : '') },
        run ? null : faceEl(m),
        run || !from ? null : el('div', { class: 'from' }, from),
        el('div', { class: 'text' }, chatWords(m)));
    }));
  }
  const last = S.chat[S.chat.length - 1];
  if (atBottom || (last && last.name === me)) box.scrollTop = box.scrollHeight;
  renderSide();
}

function renderPhrases() {
  fill($('phrases'), PHRASES.map((id) => el('button', { type: 'button', class: 'phrase',
    onclick: () => { if (press({ type: 'chat', phrase: id })) S.saying.push(null); } }, t('phrase.' + id))));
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

// Messages that did not get to the others: to send again, or to change.
function unsaid(texts) {
  const input = $('chat-input'), back = texts.filter(Boolean);
  if (back.length === 0) return;
  input.value = [...back, input.value].filter(Boolean).join(' ');
  notice(t('chat.not_sent'));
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
  const place = seat && seatNode(seat.seat);
  if (!place) return;
  for (const old of place.querySelectorAll('.say')) old.remove();
  const bubble = bubbleEl(name, true);
  if (bubble) place.append(bubble);
}

// The host's menu for a person's seat, like a context menu: mute or let chat
// again, and remove from the table.
function openSeatMenu(name, anchor) {
  const find = () => S.state && S.state.seats.find((s) => s.name === name);
  const seat = find();
  if (!seat) return;
  const item = (words, run, danger) => menuItem(words, () => { const now = find(); if (now) run(now); }, danger);
  showMenu(t('options.label', { name }), anchor,
    item(t(seat.muted ? 'menu.unmute' : 'menu.mute'), (now) => press({ type: 'mute', seat: now.seat, muted: !now.muted })),
    item(t('menu.remove'), askToRemove, true));
}

// Whoever it is may have another seat by the time the host has answered.
function askToRemove({ name, bot }) {
  confirmThen(t(bot ? 'confirm.kick.bot' : 'confirm.kick', { name }), t('confirm.kick.yes'), () => {
    const still = S.state && S.state.seats.find((s) => s.name === name && s.bot === bot);
    if (still) press({ type: 'kick', seat: still.seat });
  }, false, t('confirm.no'));
}

const menuItem = (words, run, danger = false) => el('button', { type: 'button', role: 'menuitem', class: danger ? 'danger' : '',
  onclick: () => { closeMenu(); run(); } }, words);

// The gear: end or restart the game, leave, close the table. With other people
// at the table the first two only ask: everyone has to agree.
function openGameMenu(anchor) {
  const st = S.state;
  if (!st) return;
  const together = !st.solo;
  showMenu(t('more.label'), anchor,
    st.game_over ? null : menuItem(t('manage.end'), () => confirmThen(t(together ? 'confirm.end.vote' : 'confirm.end'), t('manage.end'), () => press({ type: 'end_game' }))),
    // Between hands of a finished game nothing is lost by starting over: no need to ask.
    menuItem(t('manage.new'), () => (S.state && S.state.game_over ? press({ type: 'new_game' })
      : confirmThen(t(together ? 'confirm.new.vote' : 'confirm.new'), t('manage.new'), () => press({ type: 'new_game' })))),
    // Whom the host has sent away; only the host is told.
    ...(st.removed || []).map((name) => menuItem(t('manage.unkick', { name }), () => press({ type: 'unkick', name }))),
    menuItem(t('manage.leave'), leaveTable, true),
    // The host may close a table of their own; the main table always stays.
    st.host === st.you && st.table && st.table.id !== 1 ? menuItem(t('manage.close'), () => confirmThen(
      t('confirm.close', { name: tableName(st.table.id, st.table.name) }), t('manage.close'), () => press({ type: 'close_table' }), true), true) : null);
}

// Back to the lobby: at once, unless you still have cards in play. Without a
// connection there is nobody to tell; the server keeps the seat for a while,
// as for anyone whose connection is gone.
function leaveTable() {
  const leave = () => (S.online ? press({ type: 'leave' }) : onMessage({ type: 'left', reason: 'left' }));
  const cards = cardsOnLeaving(S.state);
  if (cards) confirmThen(t('confirm.leave.' + cards), t('manage.leave'), leave);
  else leave();
}

// The table's number in the bar: which table this is, and the way to the others.
function openTableMenu(anchor) {
  const st = S.state;
  if (!st || !st.table) return;
  const host = st.seats[st.host];
  showMenu(tableNumber(st.table.id), anchor,
    el('div', { class: 'about' }, el('b', {}, tableName(st.table.id, st.table.name)),
      [st.hand > 0 ? t('table.about.hand', { n: st.hand }) : null, t('blinds.label', { sb: st.blinds[0], bb: st.blinds[1] }),
       st.starting_chips ? t('table.about.chips', { n: money(st.starting_chips) }) : null,
       host ? t('table.about.host', { name: host.name }) : null].filter(Boolean).join(' · ')),
    S.summary ? menuItem(t('summary.button'), openSummary) : null,
    menuItem(t('table.other'), leaveTable));
}

// A small menu by the button that opened it, below it if there is room. Pressed
// again, that button puts it away.
function showMenu(name, anchor, ...items) {
  closeMenu();
  const menu = el('div', { id: 'menu', class: 'menu', role: 'menu', 'aria-label': name }, ...items);
  document.body.append(menu);
  placeMenu(menu, anchor);
  menu.querySelector('button').focus();
}

function placeMenu(menu, anchor) {
  menu.openedBy = anchor;
  const at = anchor.getBoundingClientRect();
  // In line with the side of the button that is nearer to the edge of the window
  const left = Math.min(at.left + at.right > window.innerWidth ? at.right - menu.offsetWidth : at.left,
                        window.innerWidth - menu.offsetWidth - 8);
  const below = at.bottom + 6 + menu.offsetHeight < window.innerHeight;
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top = Math.max(8, below ? at.bottom + 6 : at.top - 6 - menu.offsetHeight) + 'px';
}

function closeMenu() {
  const menu = $('menu');
  if (menu) menu.remove();
  return menu;
}

// Opens a menu, or puts it away when it is the one that is open.
const toggles = (open) => (e) => {
  const button = e.currentTarget, was = $('menu');
  if (was && was.openedBy === button) closeMenu();
  else open(button);
};

document.addEventListener('pointerdown', (e) => {
  const menu = $('menu');
  if (menu && !menu.contains(e.target) && !menu.openedBy.contains(e.target)) closeMenu();
  // A tap outside the sheet puts it away, as on iOS. Not while a dialog it
  // opened (the last hand) is up.
  if (S.sheet && !e.target.closest('.side, #side-open, dialog')) closeSheet();
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeMenu(); closeSheet(); }
});
window.addEventListener('resize', closeMenu);
$('join').addEventListener('scroll', closeMenu);     // its row moves away
// Turned from a phone layout to a wide one (or back): the panel is a column or a sheet.
compact.addEventListener('change', () => {
  if (!compact.matches) closeSheet();
  renderSide();
  if (S.joined) renderGame();         // the seats have other places now
});

$('side-open').addEventListener('click', () => (S.sheet ? closeSheet() : openSheet('chat')));
$('side-close').addEventListener('click', closeSheet);
$('home').addEventListener('click', leaveTable);
$('more').addEventListener('click', toggles(openGameMenu));
$('table-menu').addEventListener('click', toggles(openTableMenu));
$('tab-log').addEventListener('click', () => showSide('log'));
$('tab-chat').addEventListener('click', () => showSide('chat'));
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  if (!send({ type: 'chat', text })) return notice(t('conn.not_sent'));    // it stays in the box
  S.saying.push(text);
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

  body.push(el('h3', {}, t('summary.result'), el('span', {}, '· ' + t('summary.pot', { n: money(sum.pot) }))));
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
      el('td', { class: net > 0 ? 'up' : net < 0 ? 'down' : '' }, signedMoney(net)));
  }))));

  fill($('summary'),
    el('div', { class: 'head' },
      el('h2', {}, t('summary.title', { n: sum.hand })),
      closeButton(() => $('summary').close())),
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
    el('td', { class: 'chips' }, money(row.stack)),
    el('td', { class: row.net > 0 ? 'up' : row.net < 0 ? 'down' : '' }, signedMoney(row.net))));
  fill($('standings'),
    el('div', { class: 'head' },
      el('h2', {}, t('standings.title')),
      closeButton(() => $('standings').close())),
    el('div', { class: 'body' },
      el('table', { class: 'nets' },
        el('thead', {}, el('tr', {}, el('th', {}, t('standings.player')),
           el('th', { class: 'chips' }, t('standings.chips')), el('th', {}, t('standings.net')))),
        el('tbody', {}, rows))),
    el('div', { class: 'foot' },
      el('button', { class: 'primary', type: 'button', onclick: () => press({ type: 'new_game' }) }, t('manage.new'))));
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
    el('div', {}, el('b', {}, t('style.' + style)), el('span', {}, t('style.' + style + '.about'))), pic('i-check')));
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
    press({ type: 'add_bot', style: botStyle, count: botCount });
    $('bots').close();
  });
  fill($('bots'),
    el('div', { class: 'head' },
      el('h2', {}, t('bots.title')),
      closeButton(() => $('bots').close())),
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
function confirmThen(question, yes, then, danger = false, no = t('confirm.cancel')) {
  const box = $('confirm');
  delete box.dataset.decision;
  fill(box,
    el('p', {}, question),
    el('div', { class: 'foot' },
      el('button', { type: 'button', onclick: () => box.close() }, no),
      el('button', { class: danger ? 'primary danger' : 'primary', type: 'button', onclick: () => { box.close(); then(); } }, yes)));
  box.showModal();
}

function notice(text) {
  // Over the table, or, when the chat is up on a phone, there: it covers the table.
  const place = document.querySelector(S.sheet ? '.side' : '.floor');
  if ($('notice').parentNode !== place) place.append($('notice'));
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

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  tryNow();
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
  if (timer && S.turnEndsAt) {
    const left = Math.max(0, Math.ceil((S.turnEndsAt - Date.now()) / 1000));
    timer.textContent = left < 60 ? t('clock.seconds', { n: left }) : formatSeconds(left);
    timer.parentNode.classList.toggle('low', left <= 10);
  }
  for (const away of document.querySelectorAll('[data-away-until]')) {
    away.textContent = t('status.away', { n: Math.max(0, Math.ceil((Number(away.dataset.awayUntil) - Date.now()) / 1000)) });
  }
  const voteLeft = document.querySelector('[data-vote-countdown]');
  if (voteLeft && S.voteEndsAt) {
    voteLeft.textContent = t('vote.seconds', { n: Math.max(0, Math.ceil((S.voteEndsAt - Date.now()) / 1000)) });
  }
  const countdown = document.querySelector('[data-countdown]');
  if (countdown && S.nextHandAt) {
    countdown.firstChild.textContent = t('start.countdown', { n: Math.max(0, Math.ceil((S.nextHandAt - Date.now()) / 1000)) });
  }
}

// ---------------------------------------------------------------- the player's input

$('create-open').addEventListener('click', showCreate);
$('my-face').addEventListener('click', showFaces);

$('lang').addEventListener('click', () => {
  S.lang = S.lang === 'zh' ? 'en' : 'zh';
  remember(localStorage, 'th.lang', S.lang);
  renderAll();
});

function openSummary() {
  renderSummary();
  $('summary').showModal();
}
$('summary-button').addEventListener('click', openSummary);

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

// The portrait beside the name follows what is typed, a moment later.
let faceTimer = 0;
$('name').addEventListener('input', () => {
  clearTimeout(faceTimer);
  faceTimer = setTimeout(renderMyFace, 250);
});

$('name').value = remembered(localStorage, 'th.name') || '';
renderAll();
setInterval(tick, 250);
setInterval(checkConnection, 500);
window.addEventListener('online', tryNow);
window.addEventListener('offline', () => { if (S.ws) giveUpOn(S.ws); });
connect();
