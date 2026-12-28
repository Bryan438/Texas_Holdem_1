# Protocol

Newline-delimited JSON over TCP (port 4000): one JSON object per line, both directions. You can
even play by hand with `nc localhost 4000`. Browsers send and receive the same objects over a
WebSocket (`ws://host:8080/ws`), one per message.

The start of a hand as the player Ann sees it (`->` is what Ann sends; the messages are shortened
here):
```jsonc
{"type":"hello","lobby":true,"page":"70c79813493f", ...}
{"type":"lobby","tables":[{"id":1,"name":"Main table","blinds":[1,2],"seats":1, ...}], ...}
-> {"type":"join","name":"Ann"}
{"type":"welcome","seat":1,"name":"Ann","token":"024b7b63b66f2a18cbe3f1917c2246f5"}
{"type":"state","stage":"waiting","you":1, ...}
{"type":"event","kind":"call","name":"Bob","amount":1,"allin":false,"text":"Bob calls 1"}
{"type":"state","hand":1,"stage":"preflop","you":1,"turn":1,"board":[],"pot":4,"current_bet":2,
 "seats":[{"seat":0,"name":"Bob","stack":198,"bet":2,"cards":null, ...},
          {"seat":1,"name":"Ann","stack":198,"bet":2,"cards":["2d","Ah"], ...}],
 "actions":{"fold":true,"check":true,"call":0,"raise":{"min":4,"max":200}}, ...}
-> {"type":"action","action":"raise","amount":6}
{"type":"event","kind":"raise","name":"Ann","amount":6,"allin":false,"text":"Ann raises to 6"}
```
Cards are written as rank and suit: `2d`, `Tc`, `Ah`.

The server is a lobby with several tables. A connection starts in the lobby and gets `hello` and
the list of tables (`lobby`); at a table everything works as on a server with one table.

## In the lobby

Client -> server
```jsonc
{"type":"list_tables"}
{"type":"create_table","name":"Friday","blinds":[2,5],"chips":500,"password":"..."}
    // blinds 1/2, 2/5 or 5/10; chips 20-500 big blinds (default 100); password optional
    // answer: {"type":"table_created","table":3,"opened":1798261320,"key":"..."}; then join it
{"type":"join","table":3,"name":"Bryan","password":"..."}   // sit down at table 3
{"type":"join","table":3,"opened":1798261320,"name":"Bryan"}   // ...at that very table, or not at all
{"type":"close_table"}   // the host closes the table they sit at (not the main one)
{"type":"close_table","table":3,"key":"..."}   // whoever opened table 3 closes it, from anywhere
```
- `join` without `table` sits at the main table (table 1), so clients written before the lobby,
  and `thbot`, work unchanged.
- **Names** of players and tables have 1 to 24 characters, of any language. What cannot be seen in
  them is dropped, so keep the `name` that `welcome` gives you. Two names that look the same are
  the same name at a table.
- The name and token of a seat (or of chips kept) at a private table open it without the password.
- **Which table is meant**: the numbers of the tables start again whenever the server does. A
  client that remembers a table should remember `opened` (when it was opened, in seconds since
  1970) with its number, and send it when it joins again: if another table has that number by now,
  the answer is `no_table`. The main table is always the same one.
- **The `key`** of a table is a secret told only to whoever opened it. It closes the table, and
  with `"key"` in a `join` they are never kept out of it, not even by a host who removed them.

Server -> client
- `hello` - the first message of all. `page` is the version of the web page this server hands out:
  a page that was told another one before is out of date, and loads itself again.
- `lobby` - `{"type":"lobby","tables":[{"id","name","main","private","blinds","chips","seats",
  "people","bots","max","playing","host","opened"}],"max_tables","can_create"}`, on connecting, on
  getting up from a table, and whenever the list changes.

A table that nobody is connected to closes after 10 minutes, or 2 hours once a hand has been played
at it; when the lobby is full, or a visitor has 5 tables open, the one that has been empty longest
(10 minutes or more) closes earlier to make room for a new one. When a table closes, everyone still
at it gets `left` with `reason: closed` (and `by`: who closed it, if somebody did) and is back in
the lobby; a hand being played is dropped.

## At a table

Client -> server
```jsonc
{"type":"join","name":"Bryan"}
{"type":"join","name":"Bryan","token":"..."}   // take your seat back after a disconnect,
                                               // or from a connection that is dead but not noticed yet
{"type":"join","name":"Bryan","device":"..."}  // which browser or program this is: a secret (up to 64
                                               // characters) it made up once; tells who was removed
{"type":"join","name":"Robo","bot":true}       // a program, not a person (thbot says so)
{"type":"join","name":"Bryan","face":3}        // with a portrait, by its number on the web page (1 to 99;
                                               // 0, or a number that makes no sense, is none)
{"type":"start"}
{"type":"action","action":"fold"}          // also "check", "call"
{"type":"action","action":"raise","amount":20}   // raise TO 20 this round
{"type":"end_game"}   // stop and show the standings: alone with bots at once, otherwise a vote
{"type":"new_game"}   // starting chips again, hand 1 next: same rule, no vote once the game is over
{"type":"vote","agree":true}   // answer the open vote: every connected person must agree, one no drops it
{"type":"leave"}      // get up: fold now if in a hand, the seat goes when it is over;
                      // joining again with the same name and token brings the chips back,
                      // and during that hand the seat itself
{"type":"back"}       // sitting out after two timeouts in a row: deal me in again
{"type":"rebuy"}      // out of chips: the starting chips again, counted as bought in
{"type":"add_bot","style":"rl","count":2}   // the host seats bots that the server plays itself
{"type":"remove_bot","seat":3}              // the host, between hands: one of those bots goes
{"type":"kick","seat":2}                    // the host sends someone away: they stay out...
{"type":"unkick","name":"Bob"}              // ...until the host lets them sit down again
{"type":"chat","text":"nice hand"}          // talk to the table: up to 200 characters, 5 messages in 10 s
{"type":"chat","phrase":"gg"}               // a quick phrase: good_luck, nice_hand, well_played,
                                            // thinking, wow, gg
{"type":"mute","seat":2,"muted":true}       // the host stops (false: allows again) someone's chat
```

Server -> client
- `welcome` - your seat number, your name as the others see it, and a secret `token` (keep it to
  reconnect; a token belongs to one table)
- `state` - the whole table as you may see it, sent to everyone after every change:
  - the hand: `hand` (its number), `stage` (`waiting`, `preflop`, `flop`, `turn`, `river`),
    `board`, `pot`, `current_bet`, `dealer`, `small_blind`, `big_blind`, `blinds`,
    `starting_chips`, `table` (`id`, `name`), and after a hand `result`
  - `you` (your seat), `your_hand` (your best hand), `turn` (whose turn it is; -1 while an all-in is
    dealt out), `turn_time_left`, `next_hand_in` (null when nothing is planned), and, on your turn,
    `actions` with the price of a call and the range of a raise (`raise` is null when you may not)
  - `seats`: for each `seat`, `name`, `stack`, `bet` (this round), `total_bet`, `status`, `bot`, and
    `cards`: your own, and everyone's still in the hand once nobody can bet any more (`hand` says
    what each one makes), otherwise null. Where it applies also `face`, `rebuys`, `muted`, `house`
    and `style` (a bot the server plays), `idle` (sitting out after two timeouts in a row), `in_hand`
    (gone, while the cards are still in play) and `reconnect_in` (it is their turn, and everyone
    waits for them that many seconds)
  - `host` (the host's seat, -1 for none; only the host may `start`, add or remove bots, `kick`,
    `unkick` and `mute`), `host_idle` (the host has not done anything for a minute between hands:
    whoever does one of those is the host then), and, for the host only, `removed`: the names of
    those who were sent away and may not sit down
  - `solo` (ending or restarting needs nobody else), `vote` (`kind` end or new, `by`, `agreed`,
    `waiting`, `seconds_left`; null when none), `game_over`, and after `end_game` `standings` (chips
    and net per player, best first; people who left during the game are in it with `left: true`)
- `event` - a line for the game log: `text` is ready to print ("Bob raises to 20",
  "Flop: Q♥ 8♥ 4♠"); `kind` and fields such as `name`, `amount`, `allin`, `cards`, `hand` say the
  same for clients that word it themselves (the web client, in two languages)
- `hand_summary` - the hand that just ended: actions by street, board, showdown, winners; hole
  cards only for yourself and for hands shown at showdown
- `chat` - someone at the table said something: `name`, `text`, `at` (when, in seconds since 1970),
  `phrase` for a quick phrase (`text` is then its English words), and `face`, the portrait they
  chose, if any. Only people at the same table get it; bots do not chat
- `chat_history` - right after `welcome`: the table's last 50 `chat` messages, oldest first
- `left` - you are no longer seated (`reason`: `left`, `kicked`, `closed` with the table, or
  `replaced`: the same name and token joined on another connection, which has the seat now)
- `error` - why a message was rejected: `message` to print, `code` to word it yourself

## Error codes

| About | Codes |
|---|---|
| the table | `no_table` (or another one has that number now), `bad_password`, `password_wait` (5 wrong ones within a minute from this address), `table_full`, `removed` (the host sent you away and has not let you back), `already_seated`, `at_table` (leave this one first), `join_first` |
| the name | `name_invalid`, `name_taken`, `name_reserved` (somebody who lost the connection has it), `name_leaving` (free once this hand is over), `name_left` (somebody left with chips; only they can come back with it) |
| opening and closing a table | `lobby_full`, `too_many_tables` (5 open from this address), `table_name`, `bad_blinds`, `bad_chips`, `main_table` (it stays), `not_yours` (not the key of that table) |
| playing | `not_your_turn`, `no_hand`, `bad_action`, `hand_running`, `not_enough_players`, `game_over`, `has_chips` (no need to buy in) |
| the host | `not_host`, `bots_cannot`, `bad_seat`, `bad_style`, `not_house_bot`, `kick_self`, `mute_self`, `not_removed` |
| votes | `vote_open`, `no_vote` |
| the chat | `chat_empty`, `chat_long`, `chat_fast`, `bad_phrase`, `muted` |
| anything | `bad_message` |

## Rules the server applies

- Turn order, check / call / raise options, minimum raise, side pots, heads-up blinds, button
  rotation. After an all-in for less than a full raise, whoever has acted already may call or fold
  but not raise again, unless several of them add up to a full raise. A bet that nobody calls goes
  back to the bettor before the pot is paid, so "wins N" is the pot itself.
- Once at most one player still in the hand has chips to bet with, the hands are shown (event
  `runout`) and the board is dealt out a street at a time (`--runout`).
- A player who runs out of time checks if possible, otherwise folds.
- A player who disconnects during a hand keeps their cards. Once it is their turn they have 30
  seconds to come back (`--grace`; the turn timer still runs), otherwise they fold; a player who is
  all-in stays in the hand. They get their seat and chips back by joining again with the same name
  and their token; without the token nobody else can take that seat. After 10 minutes away
  (`--hold-seat`) the seat is freed between hands and the chips are kept, as if they had left.
- A hand that is cancelled by `end_game` or `new_game` returns every bet and is not written to the
  history; after `end_game` nothing is dealt until a new game (a `start` from a person begins one).
- Each hand starts when the host sends `start`; with `--next-hand N` the next one starts by itself
  after N seconds instead.
