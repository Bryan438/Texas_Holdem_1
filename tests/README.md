# Tests

```bash
make test       # builds and runs tests/run_tests with AddressSanitizer + UBSan
make -j4 test   # the same, four jobs at a time: much faster
make test-web   # the web client's logic and translations (needs Node 18+, nothing to install)

./tests/run_tests pot_   # once built: only the tests with "pot_" in their name
```
They need nothing but a compiler (`test_framework.h` is all there is to the framework). Most of them
drive a whole table or lobby through its messages, with a clock moved by hand, so that ten minutes
pass in no time.

GitHub Actions runs the build and both sets of tests on Linux and macOS for every pull request, and
on Linux again when it is merged into main. It also checks that a freshly started server hands out
the web page.

## What they cover

- hand ranking (`hand_evaluator.cpp`): every category, kickers, wheel straight, best 5 of 7
- pot splitting (`pot_calculator.cpp`): main pot, multiple side pots, uncalled bets, odd chips
- the deck: 52 different cards after every shuffle, never the same order again, no number behind it
  that could be worked out, and the same decks for the same seed where a match asks for them
- line framing (`line_buffer.h`, `transport.cpp`) across split / merged TCP reads
- clients that would hold up the others (`outbox.h`, `message_pace.h`): one that never reads is
  cut off while the game goes on, one that floods too, nothing lost or out of order for the rest
- browsers (`websocket.cpp`, `transport.cpp`): SHA-1 and base64 against known answers, the
  handshake, frames of every length, messages split over frames or reads, what a browser
  never sends, a whole WebSocket connection from handshake to close, web files served and
  paths outside `web/` refused, WebSockets from other sites refused, and a version of the page
  that changes with any of its files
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
- whoever was removed: kept out under another name, from the same browser or address, but not the
  others who share it; let back by the host only, with their chips; a removed player's seat in a
  running hand; whoever opened the table always let in; everyone back at an empty main table;
  only the latest 200 kept in mind
- names: 1 to 24 characters, invisible ones and spaces of every kind cleaned away, names that look
  the same (letters of other alphabets, too) counted as one
- people who do not respond: sitting out after two timeouts in a row and coming back, a hand
  that does not wait for them, bots exempt, a silent host replaced by whoever deals, a new
  connection taking the seat over with the token
- the lobby: the main table listed on connecting, join without a table going to it, opening
  tables with their own blinds and chips (and refusing bad names, blinds, chips, passwords,
  a full lobby, more than 5 tables from one address), private tables and their password never
  shown nor guessed by trying, Chinese names counted in characters, one table at a time and the
  list again on leaving, a refused join staying in the lobby, tables playing independently,
  coming back to a seat after a dropped connection, the host's kick sending to the lobby,
  empty tables closing after 10 minutes, or 2 hours once a hand was played, but never the main
  one, which starts afresh, the longest empty one making room when the lobby is full, no sitting
  down at another table that got the same number, the console's kick by name and table, no stop
  while anyone has a seat or chips, hands saved with their table
- bots added from the page: names, styles, the move delay, 25 whole hands that add up, seats
  for the next hand, a full table, removal only between hands and only of those bots, the
  button passed on, no play once every person has left
- the web client (`../web/tests`, run by Node): when a connection counts as dead and when to try
  again, which messages never arrived, what stays while you decide, where 1 to 12 players sit and
  their chips lie, what each player's plate says, portraits (the one chosen, or always the same
  for a name, with nothing of the name in it), raise sizes, the last-hand review, when the screen
  stays on, every string present in both languages with the same placeholders, and no word,
  picture or element asked for that is missing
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
