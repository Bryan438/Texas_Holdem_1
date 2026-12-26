# Texas Hold’em Server 🂡🂮🂱

[![CI](https://github.com/Bryan438/Texas_Holdem_1/actions/workflows/ci.yml/badge.svg)](https://github.com/Bryan438/Texas_Holdem_1/actions/workflows/ci.yml)

> **Author:** Bryan  
> **Language:** C++17  
> **Status:** 🛠 Alpha – playable, under refactor  
> **Repos:**  
> • Server, bots and web client (this repo)  
> • Terminal client → https://github.com/Bryan438/TH_Client  

![GitHub last commit](https://img.shields.io/github/last-commit/Bryan438/Texas_Holdem_1?logo=github)
![Lines of code](https://img.shields.io/tokei/lines/github/Bryan438/Texas_Holdem_1)
![License](https://img.shields.io/github/license/Bryan438/Texas_Holdem_1)

---

## Project Goal
A lightweight Texas Hold’em engine that **accepts connections from terminal clients, browsers and bots at the same table**, enforces game flow, and sends every player the full game state after each change.

---

## Architecture Overview
```mermaid
flowchart TD
  A["Clients (TH_Client)"] -- "JSON lines over TCP" --> B["transport<br/>a reading and a sending thread per client"]
  H["Bots (thbot, bot.cpp)"] -- "same protocol" --> B
  W["Browsers (web/)"] -- "same JSON over a WebSocket" --> B
  B -- "on_message / on_disconnect<br/>one at a time, under a mutex" --> C["table<br/>game state machine"]
  C -- "state / event / error<br/>via sender interface" --> B
  C --> D["hand_evaluator<br/>best 5 of 7"]
  C --> E["pot_calculator<br/>main and side pots"]
  C --> F["deck_of_card"]
  G["main (controller.cpp)<br/>calls tick() every 500 ms"] -- "turn timer" --> C
```

---

## Build & Run
```bash
make                      # builds ./thserver, ./thstats, ./thbot, ./thmatch, ./thenv and ./thdecide
./thserver                # port 4000, 5 min per turn, 200 chips, blinds 1/2; type s to start each hand
                          # then open http://localhost:8080 to play in a browser
./thserver --web-port 9000          # browsers on another port (0 = no web client)
./thserver --port 4000 --turn 60 --chips 500 --next-hand 10
./thserver --turn 0       # no time limit
./thserver --next-hand 10 # optional: start the next hand by itself 10 s after the last one
./thserver --bot-delay 2  # bots added from the web page think 2 s before each move (default 1)
./thserver --runout 3     # everyone all-in: 3 s between the flop, the turn and the river (default 2, 0 = all at once)
./thserver --grace 60     # a player who disconnects mid-hand has 60 s to come back once it is their turn (default 30, 0 = folds at once)
./thserver --hold-seat 300 # a player gone for 5 minutes gives up the seat (default 600 s, 0 = never)
./thserver --history game.jsonl     # save hands to game.jsonl (default hands.jsonl)
./thserver --no-history   # do not save hands
./thserver --verbose      # also print every message sent and received
./thserver --help
```
On the internet, behind a reverse proxy with HTTPS: [deploy/README.md](deploy/README.md)
(one script sets up a fresh Ubuntu server). The options it uses: `--bind` / `--web-bind`
(listen on one address only), `--trust-proxy` (count browsers by the address the proxy
reports), `--max-connections` / `--max-per-ip` (default 200 / 20), `--console-fifo PATH`
(console commands through a named pipe, for a server with no terminal).

One visitor cannot hold up the others. What the game sends waits in an outbox of its own per
client (`outbox.h`): whoever takes nothing for 10 seconds, or lets more than 256 KB pile up,
is cut off. So is whoever sends far more than a player ever would (`message_pace.h`: 60
messages at once, then 20 a second). From one address at most 5 tables can be open at a time,
and after 5 wrong passwords within a minute it has to wait.

While the server runs you can type into its terminal:
```
tables           the tables that are open: blinds, chips, who is seated, host, private or not
players          who is seated at each table: chips, person or bot, here / disconnected / leaving
kick NAME        remove someone from their table (a running hand is folded for them);
kick NAME 3      ...at table 3, when the name sits at more than one table
close 3          close table 3 (not the main one): everyone there goes back to the lobby
stop-when-empty  end the server as soon as nobody has a seat or chips at any table
help
```
A server started without a terminal (input from `/dev/null`) simply has no console.

Players sit down from a browser (below), from the terminal client
(https://github.com/Bryan438/TH_Client), or both at the same table.

## Play in a browser
Start `./thserver` and open **http://localhost:8080**. Friends on the same network open
`http://<your ip>:8080`. Type a name and pick a table from the lobby, or open your own; then
press **Add bots** to seat some opponents, and deal. Bots added from the page are played by
the server itself: there is nothing else to start. (Bots in another terminal,
`./thbot --bots 3`, still work as before; see Bots.)

- **The lobby** lists every table: its name, blinds, starting chips, how many people and bots
  are seated, whether a hand is running, the host, and whether it needs a password. The main
  table is always there; **Open a new table** picks a name, blinds (1/2, 2/5 or 5/10), starting
  chips (50, 100 or 200 big blinds) and, if you like, a password. Whoever opens a table sits
  down as its host. At most 20 tables are open at once, 5 of them opened by the same visitor; a
  table with nobody at it closes after 10 minutes. The main table never does; once nothing has
  been connected to it for an hour it starts afresh: no names, chips, bots or chat left from
  before.
- You sit at one table at a time. The logo at the top left, or **Leave**, brings you back to
  the lobby: at once, or, while you hold cards that are still in play, after a question. Your
  chips at that table are kept for you as usual. A reload sits you down at the same table again.
- **Closing your own table**: behind a table that was opened from this browser the lobby shows
  •••, and there **Close table**, after a question that says how many people are at it. They go
  back to the lobby, and that game is over. The browser that opened the table may do this at any
  time, also when somebody else has become its host; everybody else sees no dots. The host at the
  table finds the same under the gear.
- The page shows the table from your seat: a black table on light grey, with the board, the pot
  and your cards, above it a bar with the table's number and the blinds, below it your buttons,
  and at the side the chat and the hand log (on a phone they slide up from the bottom). Each
  player is a white plate on the table's edge with their portrait, name and chips. Their cards
  lie in front of it, and beyond the cards the chips they bet. One tab on the plate says who
  deals; the other what the player just did ("Bet", "Call"), the clock on their turn, or what
  they won and with which hand. A black frame is to act or the winner, a red tab is all-in, and
  who is out of the hand is grey. There is no winning chance beside the cards, as there is on
  television: the page does not know the other players' cards before they are shown.
- **Portraits**: press yours, beside your name in the lobby, to choose one of 24. Your browser
  remembers it, and the others see it at the table and in the chat. Until you choose, your name
  decides which face you get; bots are robots. The page draws them all itself
  (`web/avatar.js`): only the number of the one chosen goes to the server.
- The table's number in the bar (`#01`) opens what else there is to know about it: its name, the
  hand's number, the starting chips, the host, and the way back to the other tables.
- **All-in**: once nobody can bet any more, the hands are turned up and the rest of the board
  is dealt a street at a time, two seconds apart (`--runout`), each plate saying what its
  hand makes so far.
- On your turn: fold, check or call, or raise with the slider, the amount box (its arrows go a
  big blind at a time) or the ½ pot / pot / max buttons. Keys: `F` fold, `C` check or call,
  `R` raise. To fold when you could check for nothing, you are asked once more. All of it stays
  in its place while the others act, dimmed, so that the table never jumps.
- "Review last hand", under the log, shows the finished hand street by street.
- **The host** is the first person to sit down (a star on their portrait). Only the host
  deals, adds bots, and sends someone away: × on a bot's plate at once, ••• on a person's
  after a question (a person in a hand folds). With a mouse the two marks come out when you
  point at a plate. When the host leaves, sits out, or is away longer
  than the grace period, the next person in seat order takes over. A host who does nothing
  for a minute between hands holds nobody up either: whoever deals then is the new host.
  With only bots at the table, anyone may deal.
- **Not responding**: a person whose time runs out twice in a row sits out. They are not
  dealt in and nobody waits for them; "I am back", or doing anything else, ends it.
- **Add bots** (the host): pick a style (rl, equity, rules, calling, random) and how many.
  They join like anyone else, from the next hand if one is running, and wait a second
  before each move (`--bot-delay`).
- English and Chinese; the globe in the bar switches, and the choice is remembered.
- Reloading the page or losing the connection takes your seat back by itself (the page keeps the
  token), and the hand log comes back with it. If that happens during a hand, your cards stay in
  play; only once it is your turn do the others wait for you, for 30 seconds (`--grace`), before
  you fold. A phone keeps its screen on while a hand is played at your table and for five
  minutes after, since one that locks itself loses the connection. After 10 minutes away
  (`--hold-seat`) the seat goes to whoever wants it, between hands; coming back later still
  brings your chips, in a new seat. A phone that changes networks is back within about 20
  seconds: the page notices that the server has gone quiet, and the new connection takes the
  seat over from the old one. (So does a second window with the same name; the first one goes
  back to the lobby.)
- **End game** (under the gear in the bar, like the next two) stops dealing and shows who is up
  and who is down; **Restart** puts everyone back on the starting chips. Either cancels the hand
  in progress and gives its bets back.
  When everyone else at the table is a bot it happens at once. With other people at the
  table it is a vote: a bar shows who asked and who still has to answer, and it happens
  once every connected person agrees within 60 seconds. One "no", or the time running out,
  drops it. People who leave or are disconnected do not hold a vote up.
- **Leave** gets up from the table: a hand you are in is folded (all-in, you stay in for
  the showdown) and the seat goes once the hand is over; until then you can sit down on it
  again. The chips are kept for this game:
  sitting down again with the same name from the same browser brings them back, and nobody
  else can take that name. The results count people who left, with what they took.
- **Buy in again**: a player out of chips gets the button. It adds the starting chips and
  counts them as put in, so the results stay honest (a new name is a new buy-in too).

How it works: the page is plain HTML, CSS and JavaScript in `web/`, no build step and no
libraries. `thserver` serves those files itself on the web port and upgrades `/ws` to a
WebSocket (handshake, frames, SHA-1 and base64 are in `websocket.cpp`, about 300 lines, no
dependencies). Over the WebSocket travel the same JSON messages as over TCP, one per
WebSocket message instead of one per line, so the table does not know or care which kind
of client a player uses. A WebSocket is only accepted from the server's own page: another
website open in your browser cannot sit down at your table.

## Protocol
Newline-delimited JSON over TCP: one JSON object per line, both directions.
You can even play by hand with `nc localhost 4000`. Browsers send and receive the same
objects over a WebSocket (`ws://host:8080/ws`), one per message.

The server is a lobby with several tables. A connection starts in the lobby and gets the
list of tables (`lobby`); at a table everything works as on a server with one table.

Lobby (client -> server)
```jsonc
{"type":"list_tables"}
{"type":"create_table","name":"Friday","blinds":[2,5],"chips":500,"password":"..."}
    // blinds 1/2, 2/5 or 5/10; chips 20-500 big blinds (default 100); password optional
    // answer: {"type":"table_created","table":3,"opened":1798261320,"key":"..."}; then join it
{"type":"join","table":3,"name":"Bryan","password":"..."}   // sit down at table 3
{"type":"close_table"}   // the host closes the table they sit at (not the main one)
{"type":"close_table","table":3,"key":"..."}   // whoever opened table 3 closes it, from anywhere
```
`join` without `table` sits at the main table (table 1), so clients written before the lobby,
and `thbot`, work unchanged. The name and token of a seat (or of chips kept) at a private table
open it without the password. Names of players and tables have 1 to 24 characters, of any
language. The `key` of a table is a secret told only to whoever opened it. The numbers of the
tables start again whenever the server does, so a client that keeps a key should keep `opened`
(when the table was opened, in seconds since 1970) with it: only a table in the list with the same
number and the same `opened` is the one the key belongs to. Server -> client:
`{"type":"lobby","tables":[{"id","name","main","private","blinds","chips","seats","people","bots",
"max","playing","host","opened"}],"max_tables","can_create"}`,
on connecting, on getting up from a table, and whenever the list changes. Errors: `no_table`,
`bad_password`, `password_wait` (5 wrong ones within a minute from this address), `lobby_full`,
`too_many_tables` (5 open from this address), `table_name`, `bad_blinds`, `bad_chips`,
`at_table`, and for `close_table` `main_table`, `not_host` or `not_yours` (not the key of that
table). When a table closes (its host, whoever opened it or the server's `close` closed it, or it
stood empty for 10 minutes) everyone still at it gets
`left` with `reason: closed` (and `by`: who closed it) and is back in the lobby; a hand being
played is dropped.

At a table (client -> server)
```jsonc
{"type":"join","name":"Bryan"}
{"type":"join","name":"Bryan","token":"..."}   // take your seat back after a disconnect,
                                               // or from a connection that is dead but not noticed yet
{"type":"join","name":"Robo","bot":true}       // a program, not a person (thbot says so)
{"type":"join","name":"Bryan","face":3}        // with a portrait, by its number on the web page (1 to 99;
                                               // 0, or a number that makes no sense, is none)
{"type":"start"}
{"type":"action","action":"fold"}          // also "check", "call"
{"type":"action","action":"raise","amount":20}   // raise TO 20 this round
{"type":"end_game"}   // stop and show the standings: alone with bots at once, otherwise a vote
{"type":"new_game"}   // starting chips again, hand 1 next: same rule, no vote once the game is over
{"type":"vote","agree":true}   // answer the open vote; every connected person must agree, one false drops it
{"type":"leave"}      // get up: fold now if in a hand, the seat goes when it is over;
                      // joining again with the same name and token brings the chips back,
                      // and during that hand the seat itself
{"type":"back"}       // sitting out after two timeouts in a row: deal me in again
{"type":"rebuy"}      // out of chips: the starting chips again, counted as bought in
{"type":"add_bot","style":"rl","count":2}   // the host seats bots that the server plays itself
{"type":"remove_bot","seat":3}              // the host, between hands: one of those bots goes
{"type":"kick","seat":2}                    // the host sends someone away
{"type":"chat","text":"nice hand"}          // talk to the table: up to 200 characters, 5 messages in 10 s
{"type":"chat","phrase":"gg"}               // a quick phrase: good_luck, nice_hand, well_played, thinking, wow, gg
{"type":"mute","seat":2,"muted":true}       // the host stops (false: allows again) someone's chat
```

Server -> client
- `welcome` - your seat number and a secret `token` (keep it to reconnect; a token belongs to
  one table)
- `state` - the whole table as you may see it, sent to everyone after every change: stage,
  board, pot, current bet, dealer and blinds, every seat's stack / bet / status, your own hole
  cards (everyone's still in the hand once nobody can bet any more, and what each one's `hand`
  makes), your best hand, whose turn it is (-1 while an all-in is dealt out) and seconds left,
  seconds until the next hand starts, and, on your turn, the allowed actions with the raise
  range (`raise` is null when you may not); also which seats are bots, `in_hand` for a seat
  whose player is gone while the cards are still in play, `reconnect_in` when it is their turn
  and everyone waits for them, `solo` (ending or restarting needs nobody else), `vote` (`kind`
  end or new, `by`, `agreed`, `waiting`, `seconds_left`; null when none), `host` (the host's
  seat, -1 for none; only the host may `start`, add or remove bots and `kick`), `host_idle` (the
  host has not done anything for a minute between hands: whoever does one of those is the host
  then), a seat's `idle` (sitting out after two timeouts in a row; its `status` is `idle` too
  unless its cards are still in play), `starting_chips`, a seat's `rebuys` and `face` (the
  portrait its player chose, if any), and after `end_game` `game_over` with `standings` (chips
  and net per player, best first; people who left during the game are in it with `left: true`)
- `event` - a line for the game log: `text` is ready to print ("Bob raises to 20",
  "Flop: Q♥ 8♥ 4♠"); `kind` and fields such as `name`, `amount`, `allin`, `cards`, `hand`
  say the same for clients that word it themselves (the web client, in two languages)
- `error` - why a message was rejected: `message` to print, `code` to word it yourself
  (`not_your_turn`, `name_taken`, `table_full`, ...)
- `hand_summary` - the hand that just ended: actions by street, board, showdown, winners;
  hole cards only for yourself and for hands shown at showdown
- `left` - you are no longer seated (`reason`: `left`, `kicked`, `closed` with the table, or
  `replaced`: the same name and token joined on another connection, which has the seat now);
  join again to play
- `chat` - someone at the table said something: `name`, `text`, `at` (when, in seconds since
  1970), `phrase` for a quick phrase (`text` is then its English words), and `face`, the
  portrait they chose, if any. Only people at the same table get it; bots do not chat. A seat
  the host muted has `muted: true` in `state`
- `chat_history` - right after `welcome`: the table's last 50 `chat` messages, oldest first

Rules handled by the server: turn order, check/call/raise options, minimum raise, side pots,
heads-up blinds, button rotation. After an all-in for less than a full raise, whoever has acted
already may call or fold but not raise again, unless several of them add up to a full raise. A
bet that nobody calls goes back to the bettor before the pot is paid, so "wins N" is the pot
itself. Once at most one player still in the hand has chips to bet with, the hands are shown
(event `runout`) and the board is dealt out a street at a time (`--runout`). A player who runs
out of time checks if possible, otherwise folds. A player who disconnects during a hand keeps
their cards. Once it is their turn they have 30 seconds to come back (`--grace`; the turn timer
still runs), otherwise they fold; a player who is all-in stays in the hand. They get their seat
and chips back by joining again with the same name and their token; without the token nobody
else can take that seat. After 10 minutes away (`--hold-seat`) the seat is freed between hands
and the chips are kept, as if they had left. A hand that is cancelled by `end_game` or
`new_game` returns every bet and is not written to the history; after `end_game` nothing is
dealt until a new game (a `start` from a person begins one). Each hand starts when a player
sends `start`; with `--next-hand N` the next one starts by itself after N seconds instead.

## Hand history and stats
Every finished hand is appended to `hands.jsonl`, one JSON object per line: start stacks,
every player's hole cards, blinds and actions with the street and chips put in (plus
`reason` for timeouts and disconnects), board, showdown, the pot, any uncalled bet that was
`returned`, winners, and each player's net.
**The file contains everyone's cards**: it stays on the server and is never sent to players.

```bash
./thstats                 # reads hands.jsonl
./thstats game.jsonl
```
```
Player            Hands      Net   VPIP    PFR    Won  Showdowns     Best
Bob                   2      +11     0%     0%    50%        1/1       24
Alice                 2      -11    50%     0%    50%        0/1        3
```
VPIP: put money in preflop by choice (blinds don't count). PFR: raised preflop.
`thstats` also checks that every hand adds up (chips in = pot = chips out) and warns if not.

## Bots
A bot is a normal player: `thbot` connects over TCP, joins with a name and plays with the
same JSON messages as the client. It decides only from the `state` it is sent, so it sees
what a person in its seat would see, no more. The server does not need to know about bots.

```bash
./thbot                                   # one bot named Robo joins 127.0.0.1:4000
./thbot 192.168.1.20 4000 --bots 3        # Robo1, Robo2, Robo3
./thbot --name Station --style calling --delay 0.5
./thbot --style rules                     # default style: equity
./thbot --style rl                        # the learned bot (see below)
./thbot --table 3 --password owl         # sit at table 3 of the lobby (default: the main table)
./thbot --bots 3 --start                  # bots-only table: a bot starts each hand
```
By default a bot never starts a hand, so a person still types `s`. With `--start`, the
first bot starts the next hand a few seconds after the last one ends.

Styles (`bot.cpp`):
- `random` - any legal move; a baseline
- `calling` - always checks or calls, never folds or raises (a "calling station")
- `rules` - preflop: the [Chen formula](https://en.wikipedia.org/wiki/Texas_hold_%27em_starting_hands)
  scores the two hole cards; strong hands raise, middling ones call small raises, the rest fold.
  After the flop: reads its hand (set or better, top pair / overpair, a weaker pair, a flush
  or straight draw with its outs, or nothing). It bets strong hands, calls when the pot odds
  are good enough (rule of 4 and 2 for draws), semi-bluffs some draws, bluffs a little
  heads-up, and folds the rest.
- `equity` - estimates its chance of winning (its *equity*) by Monte Carlo simulation
  (`equity.cpp`): deal the unseen cards at random 1,000 times and count how often it wins,
  splitting ties. It compares that with the price of calling (call / (pot + call)), and bets
  or raises when it is well ahead of an average hand. Preflop equities are worked out once
  per kind of hand (AKs, 72o, ...) and number of opponents, then looked up.
  - **Opponent ranges.** Assuming opponents hold random cards made it call far too often:
    people rarely bet with nothing. When facing a bet after the flop, it only deals opponents
    hands that connect with the board (a pair or better using a hole card, or a flush draw),
    and for bets of half the pot or more, only top pair or better, or a flush draw. This
    took it from losing to `rules` (-26 ± 24 bb/100) to beating it.
  - **Speed.** Simulations score millions of hands, so `evaluate_fast` scores 7 cards in one
    pass (rank counts and suit bit masks) instead of trying all 21 five-card hands. It is 13x
    faster and the tests check it gives the same score as `evaluate_best`.

- `bluff` - a test opponent, not offered in the web page: a con. Before the flop it plays
  exactly the hands `rules` plays, so it looks just as tight; after the flop it bets whatever
  it holds (at the sizes `rules` bets for value) and raises a bet four times in ten with
  nothing. See [A con](#a-con-tight-then-bluffing).
- `reader` - a test opponent, not offered in the web page: `equity` that reads the bettor.
  Facing a bet after the flop, if the bettor's statistics say they bet and raise a lot
  (aggression 0.6 or more), it widens their range one step (strong -> connected -> anything),
  so it calls them down lighter.
- `lag` - a test opponent, not offered in the web page: loose and aggressive before the flop,
  as strong heads-up bots are (it raises about 80% of hands to 2.5 big blinds and defends
  wide), then `reader` after the flop: raising a lot here does not mean bluffing a lot.
  See [os3](#os3-an-opponent-that-calls-and-folds-about-right).
- `rl` - a small neural network that learned by playing the styles above and itself;
  nobody wrote its rules. It keeps statistics on each opponent and plays them differently.
  See [A bot that learns](#a-bot-that-learns).

### How strong is each bot?
`thmatch` seats bots on a real table in one process (no network) and plays many hands.
Every bot starts every hand at 100 big blinds, so nobody busts and each hand counts the same.
The same `--seed` gives the same cards and the same result.

```bash
./thmatch --hands 10000 rules calling
./thmatch --hands 5000 rules rules calling random --history bots.jsonl   # then ./thstats bots.jsonl
```
Heads-up (big blinds won per 100 hands, 95% confidence interval):

| Match | Hands | Winner | bb/100 |
|---|---|---|---|
| equity vs rules | 20,000 | equity | +9.4 ± 7.1 (seeds 2 and 3: +8.5 ± 7.6, +14.8 ± 7.6) |
| equity vs calling | 10,000 | equity | +235.9 ± 17.2 |
| equity vs random | 10,000 | equity | +156.2 ± 26.9 |
| rules vs calling | 10,000 | rules | +105.7 ± 10.4 |
| rules vs random | 10,000 | rules | +85.3 ± 19.9 |
| calling vs random | 10,000 | too close to tell | 7.0 ± 62.7 |

Six players, 10,000 hands: the two `equity` bots won +591 and +563 bb/100, the two `rules`
bots +336 and +263; `random` lost 489 and `calling` 1264. Against `rules` the margin is small:
both play tight and both mostly bet good hands, so the next step would be bots that adapt to
how each opponent plays (or learn it, see the hand history).

### A bot that learns
The `rl` style was trained with reinforcement learning (PPO): it played millions of
decisions against the other styles and was nudged towards the choices that won chips.

- **What it sees** (`rl_policy.cpp`): 37 numbers describing the spot. Its chance of winning
  against any hand and against a bettor's likely hands (the same simulation the equity bot
  uses), the price of calling, pot and stack sizes, position, its hole cards, what they make
  with the board, and the board's texture. Like every bot it only knows what a person in
  its seat would know. The built-in network also sees 10 numbers on what it has seen of
  the main opponent and of the others in earlier hands ([below](#opponent-statistics)).
- **What it can do**: fold, check or call, bet or raise half the pot, bet or raise the pot,
  or go all in. Moves that make no sense in a spot (folding when checking is free) are not
  offered.
- **The network**: two hidden layers of 64 neurons. It scores the five moves and picks one
  at random in proportion, so it does not always play the same hand the same way.
- **Training** (`rl/train.py`, adapted from [CleanRL](https://github.com/vwxyzjn/cleanrl)'s
  `ppo.py`, MIT): `thenv` runs real tables with the learner in seat 0 and the other styles
  in the rest, and talks to the Python trainer over a pipe. The reward is the big blinds won
  when a hand ends. The first network (mix2) took 6 million decisions in two runs (below),
  about fifteen minutes on a laptop; os1 trained 12 million more with opponent statistics,
  os2 12 million more against cons, about 35 minutes each, and the one built in now (os3d)
  went through four more rounds aimed at Slumbot (see
  [Opponent statistics](#opponent-statistics), [A con](#a-con-tight-then-bluffing) and
  [os3](#os3-an-opponent-that-calls-and-folds-about-right)).
- **Playing**: the trained network is built into `thbot` and `thmatch`
  (`rl_model_data.cpp`); C++ runs it directly, so playing needs no Python.

```bash
cd rl
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
# Run 1: every style, tables of 2 to 6 players -> models/rl.txt and models/rl.pt
.venv/bin/python train.py --opponents equity:5,rules:2,calling:2,random:1 --players 2,2,2,2,3,3,4,6
../thmatch --model models/rl.txt --hands 20000 rl equity  # how good is it so far?
# Run 2: train on, mostly against equity, then build the result into thbot and thmatch
.venv/bin/python train.py --start-from models/rl.pt --learning-rate 2e-4 --embed \
    --opponents equity:14,rules:4,calling:1,random:1 --players 2,2,2,2,2,3,4,6
cd .. && make
```
`train.py --help` lists the options: which styles to train against and how often
(`--opponents equity:14,rules:4,calling:1,random:1`), table sizes (`--players 2,2,3,6`),
and the PPO settings.

Heads-up results of the first network, mix2 (bb/100, 95% confidence interval; the one built
in now is compared with it [below](#opponent-statistics)):

| Match | Hands | bb/100 for rl |
|---|---|---|
| rl vs equity | 50,000 | +44.3 ± 8.2 (seed 2: +44.8 ± 8.4) |
| rl vs rules | 30,000 | +44.1 ± 7.1 |
| rl vs calling | 10,000 | +2293.9 ± 123.8 |
| rl vs random | 10,000 | +784.3 ± 74.6 |

Four players (rl, equity, rules, calling; 10,000 hands): rl +2089, equity +332, rules +140,
calling -2561.

What these numbers do and do not say. The network learned to beat *these four bots*, and it
found their habits: `equity` and `rules` fold too often to bets, so it bets a lot (heads-up
it plays 80% of hands and raises 65% before the flop), and `calling` never folds, so it puts
all its chips in with good hands. The mix of opponents matters: trained on a mix with many
weak opponents it crushed them but only broke even with `equity` (-8 ± 19); trained on
`equity` alone it lost to `calling`. It has not been measured against people, it does not
remember how an opponent played earlier hands (os1 does), and a player who sees through its
betting could beat it.

#### Self-play, and how exploitable a network is

`train.py --self-play` also seats earlier versions of the learner: every `--snapshot-every`
updates the network is saved to `rl/models/pool/`, and "rl" opponents draw one of the
latest `--pool-size` versions (plus any `--pool-anchor` networks) for each hand. `thmatch`
can seat a given network with `rl=FILE`, so versions can play each other:

```bash
cd rl
.venv/bin/python train.py --self-play --start-from models/mix2.pt --pool-anchor models/mix2.txt \
    --opponents equity:4,rules:2,calling:1,random:1,rl:8 --players 2,2,2,2,2,3,4,6 \
    --total-timesteps 12000000 --learning-rate 2e-4 --out models/sp
cd .. && ./thmatch --hands 50000 rl=rl/models/sp.txt rl=rl/models/mix2.txt
```

Beating the bots it trained against says little about how a strong player would do. A
better test: train a fresh network heads-up against only the one being tested
(`--opponents rl:1 --opponent-model FILE`, 2 million decisions) and see how much it wins.
The less such an *exploiter* wins, the harder the network is to take advantage of.

Two runs, 12 million decisions each, so far gave no network that is better on every count,
so the built-in one was left as it was:

- **self-play (sp)**: from the built-in network, against the fixed bots and its own recent
  versions (about 35 minutes).
- **league (lg1)**: from the built-in network again, with the self-play network and the two
  exploiters (of the built-in and of sp) added to the pool, the exploiters drawn twice as
  often (about an hour: more network opponents make the tables slower).

| Heads-up, bb/100 (95% interval) | built-in (mix2) | self-play (sp) | league (lg1) |
|---|---|---|---|
| vs the built-in, 50,000 hands | | +134.5 ± 13.3 | -64.3 ± 21.1 |
| vs equity, 30,000 hands | +46.2 ± 10.6 | +15.7 ± 11.1 | -56.0 ± 16.4 |
| vs rules, 30,000 hands | +44.1 ± 7.1 | +17.2 ± 9.8 | -36.4 ± 14.8 |
| vs calling, 10,000 hands | +2293.9 ± 123.8 | +2128.9 ± 118.6 | +1790.5 ± 98.8 |
| what its own exploiter wins from it, 50,000 hands | 628 ± 20 | 1108 ± 36 | 271 ± 34 |

- **sp** beats the built-in network clearly but the fixed bots by less, and is *easier* to
  exploit. Its exploiter raises nearly every hand and keeps betting: sp calls before and on
  the flop, then folds on the turn or river, after paying.
- **lg1** learned to beat those exploiters (it wins 1800 to 2400 bb/100 from them) and its
  own exploiter wins less than half of what the built-in one gives away. But it now loses
  to `equity` and `rules`: braced for opponents who raise every hand, it pays off the ones
  who bet only with good cards.

A network that does not know who it is playing has to pick one way to play against
everyone, and these opponents want opposite things (call the maniac down, fold to the
tight player).

#### Opponent statistics

So the network now also sees what it has learned about the others in earlier hands
(`opponent_stats.cpp`). Every bot keeps, per player name, from the actions everyone saw
(never hole cards; blinds and timeouts do not count):

- VPIP (puts money in preflop by choice) and PFR (raises preflop);
- aggression: bets and raises after the flop, out of bets, raises and calls;
- fold to a bet: how often they fold after the flop when someone bet before them;
- how much has been seen of them (0 for a stranger, 0.5 after 20 hands).

With few hands seen the rates stay near an average player's; older hands count less (each
new hand multiplies the old ones by 0.99), so a player who changes style is noticed. The
network gets these five for the main opponent (the one who put the most in this round)
and the average of the rest: 47 numbers instead of 37. A model with 37 inputs still loads
and plays as before. House bots, `thbot`, `thmatch` and the training tables all keep them.

Training tables keep the same opponents for a *session* of 100 to 300 hands (`--session`),
starting with nothing known; in a quarter of the sessions they change style halfway without
warning (`--switch`). `--start-from` widens a 37-input network with zero weights for the
new inputs, so it starts out playing exactly as before (checked: hand for hand the same).

```bash
cd rl
.venv/bin/python train.py --self-play --start-from models/mix2.pt \
    --pool-anchor models/mix2.txt,models/exploit-mix2.txt,models/exploit-sp.txt,models/exploit-mix2.txt,models/exploit-sp.txt \
    --pool-dir models/pool-os1 --opponents equity:4,rules:2,calling:1,random:1,rl:6 --players 2,2,2,2,2,3,4,6 \
    --session 200 --switch 25 --total-timesteps 12000000 --learning-rate 2e-4 --out models/os1
cd .. && ./thmatch --hands 30000 rl=rl/models/os1.txt equity
./thmatch --hands 4000 --switch 2000 --model rl/models/exploit-mix2.txt rl=rl/models/os1.txt rules/rl
```
The last line tests a change of style: seat 2 plays `rules` for 2000 hands, then the "rl"
style, here the exploiter of mix2 (a maniac), under the same name; `thmatch` scores the
hands after the switch on their own. `--no-reads` plays without the statistics.

The result, os1, is better than mix2 on every count we measured but one, so it became the
built-in network, until os2 below (heads-up, bb/100, 95% interval):

| Heads-up, bb/100 | os1 | os1, statistics off | mix2 |
|---|---|---|---|
| vs mix2, 50,000 hands | +58.4 ± 14.0 | +65.6 ± 15.6 | |
| vs lg1, 50,000 hands | +99.7 ± 29.5 | | +64.3 ± 21.1 |
| vs equity, 30,000 hands | +40.9 ± 10.2 | +7.8 ± 12.8 | +46.2 ± 10.6 |
| vs rules, 30,000 hands | +46.0 ± 8.6 | +20.2 ± 11.3 | +44.1 ± 7.1 |
| vs calling, 10,000 hands | +2372.0 ± 129.1 | | +2293.9 ± 123.8 |
| vs random, 10,000 hands | +662.3 ± 62.0 | | +784.3 ± 74.6 |
| vs the exploiter of mix2, 20,000 hands | +1723.4 ± 69.3 | +517.0 ± 67.6 | -628 ± 20 |
| vs the exploiter of sp, 20,000 hands | +2690.2 ± 83.0 | | -347.1 ± 43.5 |
| what its own exploiter wins from it, 50,000 hands | 112 ± 23 | | 628 ± 20 |
| `rules`, then the mix2 exploiter: hands 2001-4000 | +1674.4 ± 214.3 | | -576.9 ± 87.2 |
| the mix2 exploiter, then `rules`: hands 2001-4000 | +23.1 ± 38.8 | | +47.0 ± 28.1 |

Four players (os1, equity, rules, calling; 10,000 hands): os1 +2089, equity +325,
rules +181, calling -2595.

- The statistics do the work: switched off, os1 wins far less from `equity`, `rules` and
  the maniac. Against mix2, which plays everyone alike, they change nothing.
- The maniacs that took 628 and 347 bb/100 from mix2 now lose 1700 to 2700 to os1, and a
  fresh exploiter trained against os1 (`--opponents rl:1 --opponent-model models/os1.txt
  --session 200`, 2 million decisions) wins 112, a sixth of what mix2's gives away. lg1 had
  got its exploiter down to 271 too, but it paid for that by losing to `equity` and `rules`;
  os1 keeps beating them.
- When a tight player turns into a maniac, os1 notices almost at once. The other way round
  it is slower (+23 against +46 from the start): it takes about a hundred hands for its
  memory of the maniac to fade.
- Against `random` it wins less than mix2. `equity` is a draw within the interval.

#### A con: tight, then bluffing

Statistics can be played: a player who folds for a hundred hands looks tight, and a tight
player's bets are believed. The `bluff` style tests this. It enters the same pots `rules`
does, so its VPIP and PFR say "rock", but after the flop it bets anything. `thmatch --every N`
seats a con that changes back and forth: a seat written `rules/bluff` plays `rules` for N
hands, `bluff` for N, and so on, and the bluffing hands are scored on their own.

```bash
./thmatch --hands 40000 --every 50 rl rules/bluff
```

os1 still beat it, but it was fooled a little and left a lot on the table. With cons
switching every 50 hands it won less with its statistics than without (+70 against +99),
and against `bluff` all along it won less than mix2, which reads nobody (+112 against +169):
it gave up too often when a tight player bet.

So os2 trained on from os1, the same way plus `bluff` among the opponents and con sessions:
in a fifth of the sessions (`--con 20`) every opponent plays `rules` and `bluff` in turns of
20 to 100 hands.

```bash
cd rl
.venv/bin/python train.py --self-play --start-from models/os1.pt \
    --pool-anchor models/os1.txt,models/exploit-os1.txt,models/exploit-mix2.txt,models/exploit-sp.txt \
    --pool-dir models/pool-os2 --opponents equity:4,rules:2,calling:1,random:1,bluff:2,rl:6 \
    --players 2,2,2,2,2,3,4,6 --session 200 --switch 25 --con 20 \
    --total-timesteps 12000000 --learning-rate 2e-4 --out models/os2
```

| Heads-up, bb/100 | os2 | os2, statistics off | os1 | os1, statistics off | mix2 |
|---|---|---|---|---|---|
| vs `bluff`, 20,000 hands | +786.6 ± 51.5 | +711.0 ± 48.7 | +112.2 ± 28.0 | +94.8 ± 28.6 | +168.9 ± 23.8 |
| con every 50 hands: the bluffing hands (20,000 of 40,000) | +510.3 ± 41.5 | +641.7 ± 47.8 | +70.0 ± 23.9 | +99.2 ± 28.8 | +158.3 ± 24.3 |
| con every 200 hands | +600.4 ± 45.0 | +652.5 ± 47.7 | +99.9 ± 25.8 | +87.6 ± 28.8 | +162.2 ± 24.3 |
| con every 1000 hands | +710.6 ± 49.8 | +639.0 ± 47.9 | +105.3 ± 26.8 | +123.8 ± 29.0 | +170.6 ± 23.9 |
| vs os1, 50,000 hands | +12.6 ± 24.9 | | | | |
| vs mix2, 50,000 hands | +174.9 ± 11.8 | | +58.4 ± 14.0 | | |
| vs lg1, 50,000 hands | +190.0 ± 25.2 | | +99.7 ± 29.5 | | +64.3 ± 21.1 |
| vs equity, 30,000 hands | +45.8 ± 11.7 | | +40.9 ± 10.2 | | +46.2 ± 10.6 |
| vs rules, 30,000 hands | +44.6 ± 7.8 | | +46.0 ± 8.6 | | +44.1 ± 7.1 |
| vs calling, 10,000 hands | +2458.4 ± 133.1 | | +2372.0 ± 129.1 | | +2293.9 ± 123.8 |
| vs random, 10,000 hands | +999.6 ± 78.1 | | +662.3 ± 62.0 | | +784.3 ± 74.6 |
| vs the exploiter of mix2, 20,000 hands | +1703.1 ± 59.7 | | +1723.4 ± 69.3 | | -628 ± 20 |
| vs the exploiter of sp, 20,000 hands | +2762.3 ± 79.7 | | +2690.2 ± 83.0 | | -347.1 ± 43.5 |
| vs the exploiter of os1 (20,000 hands; for os1: 50,000) | -55.0 ± 31.4 | | -112.3 ± 22.7 | | |
| what its own exploiter wins from it, 50,000 hands | -80.3 ± 14.6 (loses) | | 112 ± 23 | | 628 ± 20 |
| `rules`, then the mix2 exploiter: hands 2001-4000 | +1631.4 ± 183.0 | | +1674.4 ± 214.3 | | -576.9 ± 87.2 |
| the mix2 exploiter, then `rules`: hands 2001-4000 | +29.2 ± 36.2 | | +23.1 ± 38.8 | | +47.0 ± 28.1 |

Four players (os2, equity, rules, calling; 10,000 hands): os2 +2141, equity +318,
rules +189, calling -2647.

- Against the con os2 wins five to seven times what os1 did: it no longer believes a tight
  player's bets just because the player was tight.
- Nothing else got worse: it ties os1, beats mix2 and lg1 by more than os1 did, and wins
  more from `random`, which os1 had been weaker at.
- A fresh exploiter trained against os2 (same as for os1: 2 million decisions, heads-up)
  found nothing: it loses 80 bb/100. That says no simple counter-strategy is easy to learn,
  not that none exists: the exploiter trained against os1 still wins 55 from os2 (112 from
  os1), so a longer or cleverer search would likely find something.
- It can still be fooled a little: with a con who switches every 50 hands, os2 wins more
  with its statistics switched off (+642 against +510). Its memory (0.99 per hand) is slow
  next to a con who changes that often.

What is still not known: how it does against people, and against a player who plans over
many hands more cleverly than switching on a timer. The exploiters here are fixed networks
that cannot plan over many hands.

#### Against Slumbot

Every number above comes from bots made here. [Slumbot](https://slumbot.com) is one of the
strongest heads-up bots there is, and it offers an API for testing other bots against it
(heads-up, blinds 50/100, 200 big blinds every hand, no account needed). `rl/slumbot.py`
plays through it: Slumbot deals, the script turns each spot into the state message our
server would send, and `thdecide` (a bot as a filter: a state in, a move out, hand summaries
remembered) answers. Every hand goes to a log, a run carries on where it stopped, and hands
that end in a fold are checked against Slumbot's own count (all agreed).

```bash
make thdecide
cd rl && python3 slumbot.py --hands 2000 --log models/slumbot/os2.jsonl
python3 slumbot.py --hands 2000 --style equity --log models/slumbot/equity.jsonl
python3 slumbot.py --summary models/slumbot/os2.jsonl
```

2,000 hands each (about 1 hand every 3 seconds), bb/100 with 95% interval:

| Bot | Against Slumbot |
|---|---|
| os2 | -131.9 ± 95.8 |
| os2, statistics off | -223.4 ± 129.8 |
| `equity` | -36.6 ± 36.5 |

Where os2 loses (2,000 hands):

| How the hand ended | Hands | bb |
|---|---|---|
| Slumbot folded | 1112 | +4797 |
| os2 folded | 325 | -2029 |
| showdown: Slumbot bet or raised last, os2 called | 228 | -3085 |
| showdown: os2 bet or raised last, Slumbot called | 332 | -2318 |
| showdown: nobody bet or raised | 3 | -3 |

- os2 loses after the flop, both ways: it calls Slumbot's bets with hands that lose, and its
  own bets get called when Slumbot holds the better hand. It plays 95% of hands; against
  Slumbot's min-raises (almost all of its preflop raises) calling wide is not the mistake.
- What beats our bots does not beat Slumbot. `equity` and `rules` give up too easily, so os2
  learned to bet a lot; Slumbot calls when it should. `equity`, which os2 beats by 46 at our
  tables, loses far less here: it folds 55% of the time before the flop and only goes to a
  showdown with good hands.
- The statistics help: without them os2 moved all in 407 times (and lost 4,200 bb in 42
  all-in pots); with them, having seen that Slumbot calls, 30 times.
- Stacks of 200 big blinds are new to os2 (it trained at 100), which may cost something too.

The next step for training was an opponent that calls and folds about as often as it should,
so that betting a lot stops paying; every opponent so far could be beaten that way.

#### os3: an opponent that calls and folds about right

Two new test opponents (see [Bots](#bots)): `reader`, which calls down a player whose
statistics say they bet all the time, and `lag`, which raises most hands before the flop as
Slumbot does and plays like `reader` after it. os2 beats `lag` by only 39 ± 22 (11 ± 31 at
200 big blinds), and loses to it with its statistics off.

`train.py --chips 200,400` gives half the training tables 200 big blinds, as at Slumbot
(the list is used in turn by the `thenv` processes). os3 trained on from os2 against
mostly `lag`, with more heads-up tables:

```bash
cd rl
.venv/bin/python train.py --self-play --start-from models/os2.pt \
    --pool-anchor models/os2.txt,models/os1.txt,models/exploit-os2.txt,models/exploit-os1.txt,models/exploit-mix2.txt \
    --pool-dir models/pool-os3 --opponents equity:3,rules:1,calling:1,random:1,bluff:2,reader:2,lag:4,rl:6 \
    --players 2,2,2,2,2,2,3,4,6 --session 200 --switch 25 --con 15 --chips 200,400 \
    --total-timesteps 12000000 --learning-rate 2e-4 --out models/os3
```

It learned to fold, but too much: an exploiter (2 million decisions, heads-up, as before)
that bets and raises nearly every hand won 165 from it. So three more rounds followed, each
starting from the last network and adding the exploiters found so far to the pool of
opponents, two exploiters per network (seeds 1 and 2) to tell a real hole from a lucky one:

- **os3b** (from os3, 8 million decisions, os3's exploiter added): now it bluffs too much;
  exploiters that call nearly everything win 346 and 327 from it.
- **os3c** (from os3, 10 million, the exploiters of os3 and os3b added): in between; its
  exploiters (again callers) win 178 and 191.
- **os3d** (from os3c, 10 million, os3c's exploiters added too, learning rate 1e-4): its two
  exploiters find nothing and lose 40 and 29, as os2's did (80 and 59). It is built in now.

```bash
.venv/bin/python train.py --self-play --start-from models/os3c.pt \
    --pool-anchor models/os3c.txt,models/os3.txt,models/os3b.txt,models/os2.txt,models/exploit-os3.txt,models/exploit2-os3.txt,models/exploit-os3b.txt,models/exploit2-os3b.txt,models/exploit1-os3c.txt,models/exploit2-os3c.txt,models/exploit-os1.txt,models/exploit-mix2.txt \
    --pool-dir models/pool-os3d --opponents equity:3,rules:1,calling:1,random:1,bluff:2,reader:2,lag:4,rl:12 \
    --players 2,2,2,2,2,2,3,4,6 --session 200 --switch 25 --con 15 --chips 200,400 \
    --total-timesteps 10000000 --learning-rate 1e-4 --out models/os3d
```

| Heads-up, bb/100 | os3d (built in) | os3c | os3b | os3 | os2 |
|---|---|---|---|---|---|
| **vs Slumbot** (os3d 8,000 hands, the others 2,000) | **-36.1 ± 43.0** | -37.6 ± 89.4 | | -101.7 ± 109.8 | -131.9 ± 95.8 |
| vs os2, 50,000 hands | +104.9 ± 19.0 | +97.6 ± 17.9 | +77.2 ± 18.8 | -4.8 ± 18.0 | |
| vs os2, 200 big blinds | +149.8 ± 24.9 | +139.0 ± 25.9 | +79.7 ± 28.6 | -27.2 ± 26.5 | |
| what its own exploiters win (seeds 1, 2) | -40, -29 (they lose) | 178, 191 | 346, 327 | 165, 103 | -80, -59 (they lose) |
| vs `lag`, 30,000 hands | +110.6 ± 18.4 | +98.2 ± 20.2 | +71.7 ± 22.9 | +114.9 ± 24.2 | +39.3 ± 22.0 |
| vs `lag`, 200 big blinds | +106.7 ± 23.1 | +123.4 ± 27.8 | +129.9 ± 34.5 | +225.4 ± 38.2 | +11.1 ± 30.5 |
| vs `reader` | +103.1 ± 18.8 | +111.9 ± 19.8 | +103.2 ± 20.1 | +107.7 ± 20.4 | +86.4 ± 18.9 |
| vs `equity` | +57.6 ± 9.9 | +60.4 ± 11.0 | +55.0 ± 11.0 | +45.9 ± 12.1 | +45.8 ± 11.7 |
| vs `rules` | +45.8 ± 8.4 | +52.1 ± 7.6 | +48.1 ± 8.1 | +42.7 ± 8.4 | +44.6 ± 7.8 |
| vs os1, 50,000 hands | +4.9 ± 24.9 | -59.2 ± 27.9 | -54.8 ± 28.5 | +93.1 ± 25.8 | +12.6 ± 24.9 |
| vs mix2 | +173.0 ± 9.7 | +211.4 ± 10.4 | +256.6 ± 12.6 | +231.2 ± 11.3 | +174.9 ± 11.8 |
| vs lg1 | +69.9 ± 21.8 | +129.7 ± 24.4 | +133.6 ± 25.4 | +116.0 ± 24.1 | +190.0 ± 25.2 |
| vs the exploiter of os1 | +213.7 ± 45.7 | +74.3 ± 37.0 | +56.5 ± 36.3 | +11.7 ± 28.6 | -55.0 ± 31.4 |
| con every 50: the bluffing hands | +719.9 ± 52.6 | +719.0 ± 49.3 | +666.6 ± 49.7 | +646.9 ± 46.9 | +510.3 ± 41.5 |
| the same, statistics off | +689.1 ± 51.2 | +821.3 ± 54.8 | +786.8 ± 56.6 | +802.3 ± 53.8 | +641.7 ± 47.8 |
| vs `random` | +978.1 ± 75.5 | +1139.9 ± 84.1 | +1262.7 ± 88.0 | +1277.8 ± 92.1 | +999.6 ± 78.1 |

Against Slumbot, how the hands ended; showdowns are split by who bet or raised last. os3d
played 8,000 hands (the first run carried on to 4,000, plus two runs of 2,000 that started
their statistics afresh, seeds 5 and 6), the others 2,000:

| bb | os2 | os3 | os3c | os3d, first 2,000 | os3d, all 8,000 |
|---|---|---|---|---|---|
| we bet last, Slumbot called | 332 hands, -2318 | 257, -3660 | 306, -1073 | 279, +321 | 1156, **-115** |
| Slumbot bet last, we called | 228 hands, -3085 | 89, -1061 | 288, -1457 | 325, -1183 | 1287, **-7797** |
| Slumbot folded | 1112 hands, +4797 | 1245, +5886 | 1063, +4106 | 998, +3713 | 4074, +14774 |
| we folded | 325 hands, -2029 | 409, -3199 | 341, -2329 | 398, -2652 | 1480, -9749 |

- os3d loses to Slumbot by 36 ± 43 over 8,000 hands. Its first 2,000 (+10 ± 97) were lucky:
  the 6,000 after them lost 51 ± 47. That is about 100 bb/100 better than os2, but no better
  than `equity` (-37 ± 37): training stopped Slumbot from exploiting it, and has not yet
  found anything that beats Slumbot's play.
- The gain is at the showdown. Its bets are no longer called by better hands: about even
  over 1,156 such showdowns (-0.1 bb each), where os2 lost 7 bb each. Calling Slumbot's bets
  is the leak that is left: -6.1 bb each over 1,287 calls (os2: -13.5). It bluffs less, so
  Slumbot folds less (half the hands against 56% for os2).
- It never folded before the flop in 8,000 hands (every small blind played, 50% raised).
  Slumbot's raises are nearly all min-raises, so the price is low, but it may be what puts
  os3d in so many spots after the flop where it has to call or give up.
- os3 alone was not enough: it stopped calling (89 calls to showdown against 228) but bet
  into Slumbot's calls with weak hands (-3,660). Plugging one hole opened another each round
  (folds too much, bluffs too much); adding every exploiter to the pool, both kinds at once,
  is what settled it.
- At our tables os3d beats os2 by 105 (150 at 200 big blinds) and every other version and
  exploiter; it ties os1. It wins less than os2 from lg1 (+70 against +190), which plays
  looser. Its statistics now help against fast cons (+720 with, +689 without), where os2's
  hurt (+510 against +642).

## Test
```bash
make test       # builds and runs tests/run_tests with AddressSanitizer + UBSan
make -j4 test   # the same, four jobs at a time: much faster
make test-web   # the web client's logic and translations (needs Node 18+, nothing to install)

./tests/run_tests pot_   # once built: only the tests with "pot_" in their name
```
GitHub Actions runs the build and both sets of tests on Linux and macOS for every pull
request, and on Linux again when it is merged into main. It also checks that a freshly
started server hands out the web page.

Tests have no external dependencies (`tests/test_framework.h`). They cover:
- hand ranking (`hand_evaluator.cpp`): every category, kickers, wheel straight, best 5 of 7
- pot splitting (`pot_calculator.cpp`): main pot, multiple side pots, uncalled bets, odd chips
- line framing (`line_buffer.h`, `transport.cpp`) across split / merged TCP reads
- clients that would hold up the others (`outbox.h`, `message_pace.h`): one that never reads is
  cut off while the game goes on, one that floods too, nothing lost or out of order for the rest
- browsers (`websocket.cpp`, `transport.cpp`): SHA-1 and base64 against known answers, the
  handshake, frames of every length, messages split over frames or reads, what a browser
  never sends, a whole WebSocket connection from handshake to close, web files served and
  paths outside `web/` refused, WebSockets from other sites refused
- the fields of `event` and `error` messages
- coming back after a disconnect: cards kept, no time lost before one's turn, the hand played
  on, folded when the time is up, all-in players left in, the turn timer still applied
- all-ins dealt out a street at a time: the hands shown first and only then, the uncalled bet
  back at once, nobody folded by leaving or losing the connection meanwhile, the same result
- ending and restarting a game: at once for a person alone with bots, never by a bot, the
  hand cancelled with every chip returned and nothing written to the history, standings,
  nothing dealt after the end
- people playing together: leaving between hands and during one (folded, recorded, seat
  freed when the hand is over, name not taken back meanwhile, the button kept), the server
  removing someone, and votes (everyone must agree, one no or 60 s drops it, a second ask
  counts as a yes, people who leave or drop out and people who join late)
- the host and chips that stay with a person: the first person (not a bot) is host, only
  they deal / add bots / kick, the host handed over on leaving or staying away but not on a
  reload, anyone deals at a bots-only table; chips back after leaving (only with the token),
  a seat given away keeping its owner's chips, a seat freed after 10 minutes away (between
  hands only, never a bot of the server's), people who left in the standings, buying in
  again only when out of chips and counted against you
- people who do not respond: sitting out after two timeouts in a row and coming back, a hand
  that does not wait for them, bots exempt, a silent host replaced by whoever deals, a new
  connection taking the seat over with the token
- the lobby: the main table listed on connecting, join without a table going to it, opening
  tables with their own blinds and chips (and refusing bad names, blinds, chips, passwords,
  a full lobby, more than 5 tables from one address), private tables and their password never
  shown nor guessed by trying, Chinese names counted in characters, one table at a time and the
  list again on leaving, a refused join staying in the lobby, tables playing independently,
  coming back to a seat after a dropped connection, the host's kick sending to the lobby,
  empty tables closing after 10 minutes but never the main one, which starts afresh after an
  hour with nothing connected, the console's kick by name
  and table, no stop while anyone has a seat or chips, hands saved with their table
- bots added from the page: names, styles, the move delay, 25 whole hands that add up, seats
  for the next hand, a full table, removal only between hands and only of those bots, the
  button passed on, no play once every person has left
- the web client (`web/tests`, run by Node): where 1 to 12 players sit and their chips lie, what
  each player's plate says, portraits (the one chosen, or always the same for a name, with
  nothing of the name in it), raise sizes, the last-hand review, when the screen stays on, every
  string present in both languages with the same placeholders, and no word, picture or element
  asked for that is missing
- full hands driven through `table::on_message` with a fake clock: state reaching every
  player after every action, private hole cards, minimum raises, all-ins, turn timer,
  disconnect and reconnect (with and without the token), the next-hand countdown,
  late joiners, busted players
- hand history: what is recorded, what each player is sent, the history file, stats, and
  40 hands of random folds / calls / raises / all-ins that must all add up
- bots: card codes, Chen scores, hand reading (made hands, draws and outs), the moves the
  rules and equity bots pick in set spots, raises kept inside the allowed range, whole matches
  where every move must be legal and every hand add up, same seed same result, and both bots
  beating the baselines
- the learned bot: the numbers it sees in set spots, only sensible moves offered, every choice
  turned into a legal move, model files read and bad ones refused with a reason, training
  tables that play legal hands and repeat with the same seed, and the built-in network
  beating the baselines
- opponent statistics: a maniac told from a rock, blinds and timeouts not counted, a change
  of style noticed, the main opponent picked from the state, 37-input models still playing,
  training sessions that keep their opponents, and a match seat that switches style
- the con (`bluff`): the same preflop moves as `rules`, bets and bluff raises after the flop,
  a match seat that switches back and forth (`--every`), and training sessions of cons
- equity: known all-in odds (AA 85%, 72o 35%), split pots and kickers, the nuts, opponent
  ranges, the preflop table, and `evaluate_fast` agreeing with `evaluate_best` on 100,000
  random hands

JSON: [nlohmann/json](https://github.com/nlohmann/json) v3.11.3, vendored in `third_party/` (MIT).
