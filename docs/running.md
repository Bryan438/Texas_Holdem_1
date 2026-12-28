# Running the server

```bash
make            # ./thserver, and the tools: ./thstats, ./thbot, ./thmatch, ./thenv, ./thdecide
./thserver      # browsers on port 8080, terminal clients and bots on port 4000
```
It needs a C++17 compiler and `make`, on macOS or Linux, and nothing else. For a server on the
internet, with HTTPS: [deploy/README.md](../deploy/README.md) (one script sets up a fresh Ubuntu
machine).

## Options

`./thserver --help` lists them, too.

| Option | Default | Meaning |
|---|---|---|
| `--web-port N` | 8080 | port for browsers; 0 = no web page |
| `--port N` | 4000 | port for terminal clients and bots |
| `--turn N` | 300 | seconds for each turn; 0 = no limit |
| `--chips N` | 200 | starting chips at the main table |
| `--next-hand N` | 0 | start the next hand by itself after N seconds; 0 = the host deals each one |
| `--bot-delay S` | 1 | seconds a bot added from the page waits before each move |
| `--runout S` | 2 | everyone all-in: seconds between the flop, the turn and the river; 0 = all at once |
| `--grace N` | 30 | seconds the others wait for a player who lost the connection, once it is their turn; 0 = they fold at once |
| `--hold-seat N` | 600 | seconds until a player who is gone gives up the seat (the chips are kept); 0 = never |
| `--history FILE` | hands.jsonl | where finished hands are saved |
| `--no-history` | | do not save them |
| `--web DIR` | web | folder with the page's files (default: next to the program) |
| `--verbose` | | print every message sent and received |

For a server that strangers can reach:

| Option | Default | Meaning |
|---|---|---|
| `--bind ADDR`, `--web-bind ADDR` | all | listen on this address only (127.0.0.1 behind a reverse proxy) |
| `--trust-proxy` | | count browsers by the address the proxy on this machine reports |
| `--max-connections N` | 200 | open connections in all |
| `--max-per-ip N` | 20 | open connections from one address |
| `--console-fifo PATH` | | also take console commands from this named pipe, for a server with no terminal |

## The console

While the server runs you can type into its terminal:
```
tables           the tables that are open: blinds, chips, who is seated, host, private or not
players          who is seated at each table: chips, person or bot, here / disconnected / leaving
kick NAME        remove someone from their table (a running hand is folded for them); like
                 anyone the host removes, they stay out until the host lets them back
kick NAME 3      ...at table 3, when the name sits at more than one table
close 3          close table 3 (not the main one): everyone there goes back to the lobby
stop-when-empty  end the server as soon as nobody has a seat or chips at any table
help
```
A server started without a terminal (input from `/dev/null`) simply has no console.

Everything lives in memory: when the server stops, the tables and the chips are gone. Only the
hand history stays.

## Nobody can hold up the others

- What the game sends waits in an outbox of its own per client (`outbox.h`): whoever takes nothing
  for 10 seconds, or lets more than 256 KB pile up, is cut off. So is whoever sends far more than a
  player ever would (`message_pace.h`: 60 messages at once, then 20 a second).
- From one address at most 5 tables can be open at a time, and after 5 wrong passwords within a
  minute it has to wait.
- A table remembers the latest 200 people who left it with chips, and the latest 200 who were
  removed: coming and going under new names all day does not slow it down.

## The cards

The deck is shuffled anew for every hand, with random numbers from the operating system for every
single card (`deck_of_card.cpp`). A generator started from one number would not do: a computer that
knows its own two cards and the board could work out that number, and with it every hand to come.
Each player is sent only what they may see. Matches between bots (`thmatch --seed N`) and the tests
use repeatable decks instead.

## Hand history and statistics

Every finished hand is appended to `hands.jsonl`, one JSON object per line: start stacks, every
player's hole cards, blinds and actions with the street and chips put in (plus `reason` for
timeouts and disconnects), board, showdown, the pot, any uncalled bet that was `returned`, winners,
and each player's net.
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
