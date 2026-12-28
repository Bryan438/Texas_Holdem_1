# Playing in a browser

Open **[yzcard.app](https://yzcard.app)**, or start `./thserver` yourself and open
**http://localhost:8080** (friends on the same network: `http://<your ip>:8080`). Type a name,
pick a table from the lobby or open your own, press **Add bots** if you want opponents, and
deal. The page is in English and Chinese; the globe in the bar switches, and your browser
remembers the choice.

## The lobby

- It lists every table: its name, blinds, starting chips, how many people and bots are seated,
  whether a hand is running, the host, and whether it needs a password. The main table is always
  there. **Open a new table** picks a name, blinds (1/2, 2/5 or 5/10), starting chips (50, 100 or
  200 big blinds) and, if you like, a password. Whoever opens a table sits down as its host.
- **Your name** has 1 to 24 characters of any language. What nobody can see in it is dropped, and
  a name that only looks like somebody else's at the table counts as the same one, so nobody can
  pass for another player.
- **Your portrait**: press it, beside your name, to choose one of 24. Your browser remembers it,
  and the others see it at the table and in the chat. Until you choose, your name decides which
  face you get; bots are robots. The page draws them all itself (`web/avatar.js`): only the number
  of the one chosen goes to the server.
- You sit at one table at a time. The logo at the top left, or **Leave**, brings you back to the
  lobby: at once, or, while you hold cards that are still in play, after a question. Your chips at
  that table are kept for you. A reload sits you down at the same table again.
- **How long a table stays**: a table that everybody has left, or lost the connection to, closes
  after 10 minutes, or after 2 hours once a hand has been played at it, so that a break with every
  phone locked costs nobody their chips. The main table never closes: it starts afresh after the
  same time, with no names, chips, bots or chat left from before.
- At most 20 tables are open at once, 5 of them opened by the same visitor. When there is no room
  for another one, the table that has stood empty longest makes room for it, provided that is 10
  minutes or more.
- **Closing your own table**: behind a table that was opened from this browser the lobby shows
  •••, and there **Close table**, after a question that says how many people are at it. They go
  back to the lobby, and that game is over. The browser that opened the table may do this at any
  time, also when somebody else has become its host; everybody else sees no dots. The host at the
  table finds the same under the gear.

## At the table

- You see the table from your own seat: the board and the pot in the middle, your cards in front
  of you, your buttons below, and at the side the chat and the hand log (on a phone they slide up
  from the bottom). Each player is a white plate on the table's edge with their portrait, name and
  chips; their cards lie in front of it, and beyond the cards the chips they bet. One tab on the
  plate says who deals; the other what the player just did ("Bet", "Call"), the clock on their
  turn, or what they won and with which hand. A black frame is to act or the winner, a red tab is
  all-in, and who is out of the hand is grey. There is no winning chance beside the cards, as
  there is on television: the page does not know the other players' cards before they are shown.
- The table's number in the bar (`#01`) opens what else there is to know about it: its name, the
  hand's number, the starting chips, the host, and the way back to the other tables.
- **On your turn**: fold, check or call, or raise with the slider, the amount box (its arrows go a
  big blind at a time) or the ½ pot / pot / max buttons. Keys: `F` fold, `C` check or call,
  `R` raise. To fold when you could check for nothing, you are asked once more. A raise that nobody
  could answer, because everybody else still in is all-in, is not offered. All of it stays in its
  place while the others act, dimmed, so that the table never jumps, and an amount you are typing
  stays when somebody sits down or drops out.
- **All-in**: once nobody can bet any more, the hands are turned up and the rest of the board is
  dealt a street at a time, two seconds apart, each plate saying what its hand makes so far.
- **Review last hand**, under the log, shows the finished hand street by street.
- **Buy in again**: a player out of chips gets the button. It adds the starting chips and counts
  them as put in, so the results stay honest (a new name is a new buy-in too).
- **End game** (under the gear, like the next one) stops dealing and shows who is up and who is
  down; **Restart** puts everyone back on the starting chips. Either cancels the hand in progress
  and gives its bets back. When everyone else at the table is a bot it happens at once. With other
  people at the table it is a vote: a bar shows who asked and who still has to answer, and it
  happens once every connected person agrees within 60 seconds. One "no", or the time running out,
  drops it. People who leave or are disconnected do not hold a vote up.
- **Leave** gets up from the table: a hand you are in is folded (all-in, you stay in for the
  showdown) and the seat goes once the hand is over; until then you can sit down on it again. The
  chips are kept for this game: sitting down again with the same name from the same browser brings
  them back, and nobody else can take that name. The results count people who left, with what they
  took.

## The host

- The host is the first person to sit down (a star on their portrait). Only the host deals, adds
  bots and sends someone away. When the host leaves, sits out, or is away longer than half a
  minute, the next person in seat order takes over. A host who does nothing for a minute between
  hands holds nobody up either: whoever deals then is the new host. With only bots at the table,
  anyone may deal.
- **Add bots**: pick a style ([rl, equity, rules, calling, random](bots.md)) and how many. The
  server plays them. They join like anyone else, from the next hand if one is running, and wait a
  second before each move.
- **Sending someone away**: the × on a bot's plate, or ••• on a person's, where the host can also
  mute them in the chat. With a mouse these marks come out when you point at a plate. Both ask
  first; someone who is in a hand folds.
- **Whoever was sent away stays away.** They cannot sit down at that table again, under another
  name either, until the host lets them: under the gear, **Let Bob sit down again**. Their chips
  are kept meanwhile. Whoever opened the table can always come back to it, and at the main table,
  which is everybody's, all may come back once nobody is seated there. There are no accounts, so
  somebody determined can still return from another browser on another network: a table with a
  password keeps strangers out from the start.

## Time and connections

- **The clock**: 5 minutes for each turn. A player who runs out of time checks if possible, and
  folds otherwise. A person whose time runs out twice in a row sits out: they are not dealt in and
  nobody waits for them; "I am back", or doing anything else, ends it.
- **Losing the connection**, or reloading the page, does not lose your seat: the page sits down
  again by itself, and the hand log comes back with it. If that happens during a hand, your cards
  stay in play; only once it is your turn do the others wait for you, for 30 seconds, before you
  fold. After 10 minutes away the seat goes to whoever wants it, between hands; coming back later
  still brings your chips, in a new seat.
- **Noticing it**: a connection can die without a word, on a phone that was locked or changed
  networks. The page asks the server for a sign of life when it comes back into sight, when a
  press gets no answer, and whenever it has been quiet for 10 seconds, and opens a new connection
  when nothing comes back: a few seconds after a press or an unlocked screen, about 15 seconds
  otherwise. The new connection takes the seat over from the old one. (So does a second window of
  the same browser under the same name; the first one goes back to the lobby.)
- **Nothing is lost silently**: while there is no connection the buttons are dimmed and the bar
  says so. A chat message that did not get through is put back into its box, and if your last press
  was lost, the page asks you to press again.
- A phone keeps its screen on while a hand is played at your table and for five minutes after.
- When the site is updated, a page that is open loads the new version by itself.

These times are the server's defaults; its [options](running.md#options) change most of them.

## How it works

The page is plain HTML, CSS and JavaScript in `web/`, no build step and no libraries. `thserver`
serves those files itself on the web port and upgrades `/ws` to a WebSocket (handshake, frames,
SHA-1 and base64 are in `websocket.cpp`, about 300 lines, no dependencies). Over the WebSocket
travel the same [JSON messages](protocol.md) as over TCP, one per WebSocket message instead of one
per line, so the table does not know or care which kind of client a player uses. A WebSocket is
only accepted from the server's own page: another website open in your browser cannot sit down at
your table.

There are no accounts and no cookies. The browser itself keeps your name, portrait and language,
the secret that brings you back to your seat, the secrets of the tables you opened, and a random
number that tells a table it is the same browser again (that is how it knows whoever was sent
away); and, until the tab is closed, which table you sit at, with its password, and the hand log.
