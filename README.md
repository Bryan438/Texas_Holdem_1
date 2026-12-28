# Texas Hold'em

[![CI](https://github.com/Bryan438/Texas_Holdem_1/actions/workflows/ci.yml/badge.svg)](https://github.com/Bryan438/Texas_Holdem_1/actions/workflows/ci.yml)

No-limit Texas Hold'em with friends, in the browser. Open a table, have the others open the same
page, and add bots if you are short of players.

**Play it at [yzcard.app](https://yzcard.app)**: on a phone or a computer, in English or Chinese,
with no account and nothing to install. The chips are play money only.

![A table on a computer: six players, the flop, and the chat at the side](docs/images/table.jpg)

<p align="center">
  <img src="docs/images/phone-lobby.jpg" width="32%" alt="The lobby on a phone">
  <img src="docs/images/phone-turn.jpg" width="32%" alt="Your turn at the table, on a phone">
  <img src="docs/images/phone-won.jpg" width="32%" alt="A hand that was won, with the page in Chinese">
</p>

## What it does

- **Tables of your own.** A lobby with up to 20 tables, each for up to 12 players, with its own
  blinds and starting chips and, if you like, a password.
- **The whole game.** Side pots, minimum raises, uncalled bets, heads-up blinds. An all-in is dealt
  out street by street, the last hand can be gone through again, and at the end you see who is up
  and who is down.
- **Fair cards.** The deck is shuffled with random numbers from the operating system, and a
  player's browser is never told a card that player may not see.
- **Bots.** Five styles, from one that does anything at random to a small neural network that
  learned by playing, and that pays attention to how you play.
- **Made for bad connections.** A locked phone, a tunnel or a reload does not cost you your seat:
  the page sits down again by itself, and your cards stay in play meanwhile.
- **Little to it.** The server is C++17 and speaks HTTP and WebSocket itself; the page is plain
  HTML, CSS and JavaScript. No framework, no database, nothing to install but a compiler.

How all of this works at the table: [Playing in a browser](docs/playing.md).

## Run it yourself

```bash
git clone https://github.com/Bryan438/Texas_Holdem_1.git
cd Texas_Holdem_1
make -j4
./thserver
```
Then open **http://localhost:8080**; friends on the same network open `http://<your ip>:8080`. It
takes a C++17 compiler and `make`, on macOS or Linux.

```bash
./thserver --turn 60 --next-hand 10     # a minute per turn, the next hand after 10 s
./thserver --web-port 9000 --chips 500  # another port, 500 chips at the main table
./thserver --help                       # every option
```
While it runs, its terminal takes commands such as `tables`, `players` and `kick NAME`. Every
option and command is in [Running the server](docs/running.md); how to put it on the internet, with
HTTPS and updates, in [deploy/README.md](deploy/README.md).

You can also play in a terminal, with [TH_Client](https://github.com/Bryan438/TH_Client), or let
bots sit down from the command line:
```bash
./thbot --bots 3 --style rl     # three of the learned bots at the main table
```

## How it works

```mermaid
flowchart TD
  W["Browsers (web/)"] -- "JSON over a WebSocket" --> B["transport, websocket<br/>a reading and a sending thread per client"]
  T["Terminal client (TH_Client)<br/>and thbot"] -- "the same JSON over TCP, one line each" --> B
  B -- "one message at a time, under one lock" --> L["lobby<br/>opens and closes tables, passwords"]
  L --> C["table<br/>one game: the rules, turns, votes, chat"]
  C -- "state, event, error:<br/>to each player what they may see" --> B
  C --> D["deck_of_card, hand_evaluator,<br/>pot_calculator"]
  C --> H["bot, equity, rl_policy<br/>the bots the server plays"]
  C -- "finished hands" --> S["hands.jsonl, read by thstats"]
  G["controller (main)<br/>options, console, a tick every 500 ms"] --> L
```

- Every client speaks the [same protocol](docs/protocol.md): small JSON messages, in a WebSocket or
  one per line. After each change the table sends every player the whole state as that player may
  see it, so a page that was away for a moment is up to date with one message.
- A table is a plain state machine. It knows nothing about sockets, and takes the time from a clock
  that the tests turn by hand.
- Tables and chips live in memory only: when the server stops, they are gone. Finished hands are
  written to a file.

| Where | What |
|---|---|
| `controller.cpp` | the program `thserver`: options, console, the tick |
| `transport.*`, `websocket.*`, `outbox.h`, `message_pace.h`, `connection_limits.h` | connections, the web page's files, and what a single visitor may use up |
| `lobby.*` | the list of tables, opening and closing them |
| `table.*`, `player.*` | a game, from sitting down to the showdown |
| `card.*`, `deck_of_card.*`, `hand_evaluator.*`, `pot_calculator.*` | cards, the best five of seven, main and side pots |
| `bot.*`, `equity.*`, `rl_policy.*`, `opponent_stats.*` | the bots |
| `thbot.cpp`, `thmatch.cpp`, `thstats.cpp` | tools: a bot that joins over the network, bots against each other, statistics of the hands played |
| `rl/`, `thenv.cpp`, `thdecide.cpp` | training the learned bot, and playing it against programs elsewhere |
| `web/` | the page |
| `deploy/` | a server on the internet: set up, update, look after |

## Read more

| Page | What it covers |
|---|---|
| [Playing in a browser](docs/playing.md) | the lobby, the table, the host, what happens when a connection is lost |
| [Running the server](docs/running.md) | options, console, limits, the shuffle, hand history and statistics |
| [Protocol](docs/protocol.md) | every message and error code, for writing a client or a bot |
| [Bots](docs/bots.md) | the five styles, how strong they are, how the learned one works |
| [How the learned bot was trained](docs/training.md) | every version with its measurements, and matches against Slumbot |
| [On the internet](deploy/README.md) | an Ubuntu server with HTTPS, updates, what protects it |
| [Tests](tests/README.md) | what they cover |

## Tests

```bash
make -j4 test    # the server and the bots, with AddressSanitizer and UBSan
make test-web    # the page's logic and its two languages (Node 18+)
```
GitHub runs both for every pull request, on Linux and macOS.

## Credits

Made by Bryan. [nlohmann/json](https://github.com/nlohmann/json) v3.11.3 (MIT) comes along in
`third_party/`; `rl/train.py` is adapted from [CleanRL](https://github.com/vwxyzjn/cleanrl)'s
`ppo.py` (MIT).
