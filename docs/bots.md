# Bots

**Add bots** on the page, or the message `add_bot`, seats bots that the server plays itself.
`thbot` is the same code as a program of its own: it connects over TCP, joins with a name and
plays with the same [JSON messages](protocol.md) as any other client. Either way a bot decides
only from the `state` it is sent, so it sees what a person in its seat would see, no more.

| Style | In short |
|---|---|
| `rl` | a small neural network that learned by playing, and reads its opponents; the strongest against the others here |
| `equity` | works out its chance of winning by simulation and compares it with the price |
| `rules` | plays by the book: good hands, pot odds, a bluff now and then |
| `calling` | never folds and never raises |
| `random` | anything the rules allow |

## The program thbot
```bash
./thbot                                   # one bot named Robo joins 127.0.0.1:4000
./thbot 192.168.1.20 4000 --bots 3        # Robo1, Robo2, Robo3
./thbot --name Station --style calling --delay 0.5
./thbot --style rules                     # default style: equity
./thbot --style rl                        # the learned bot
./thbot --table 3 --password owl          # sit at table 3 of the lobby (default: the main table)
./thbot --bots 3 --start                  # bots-only table: a bot starts each hand
```
By default a bot never starts a hand, so a person still types `s`. With `--start`, the
first bot starts the next hand a few seconds after the last one ends.

## The styles
In `bot.cpp`:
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
  nothing. See [A con](training.md#a-con-tight-then-bluffing).
- `reader` - a test opponent, not offered in the web page: `equity` that reads the bettor.
  Facing a bet after the flop, if the bettor's statistics say they bet and raise a lot
  (aggression 0.6 or more), it widens their range one step (strong -> connected -> anything),
  so it calls them down lighter.
- `lag` - a test opponent, not offered in the web page: loose and aggressive before the flop,
  as strong heads-up bots are (it raises about 80% of hands to 2.5 big blinds and defends
  wide), then `reader` after the flop: raising a lot here does not mean bluffing a lot.
  See [os3](training.md#os3-an-opponent-that-calls-and-folds-about-right).
- `rl` - a small neural network that learned by playing the styles above and itself;
  nobody wrote its rules. It keeps statistics on each opponent and plays them differently.
  See [A bot that learns](#a-bot-that-learns).

## How strong is each bot?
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

## A bot that learns
The `rl` style was trained with reinforcement learning (PPO): it played millions of
decisions against the other styles and was nudged towards the choices that won chips.

- **What it sees** (`rl_policy.cpp`): 37 numbers describing the spot. Its chance of winning
  against any hand and against a bettor's likely hands (the same simulation the equity bot
  uses), the price of calling, pot and stack sizes, position, its hole cards, what they make
  with the board, and the board's texture. Like every bot it only knows what a person in
  its seat would know. The built-in network also sees 10 numbers on what it has seen of
  the main opponent and of the others in earlier hands ([more](training.md#opponent-statistics)).
- **What it can do**: fold, check or call, bet or raise half the pot, bet or raise the pot,
  or go all in. Moves that make no sense in a spot (folding when checking is free) are not
  offered.
- **The network**: two hidden layers of 64 neurons. It scores the five moves and picks one
  at random in proportion, so it does not always play the same hand the same way.
- **Training** (`rl/train.py`, adapted from [CleanRL](https://github.com/vwxyzjn/cleanrl)'s
  `ppo.py`, MIT): `thenv` runs real tables with the learner in seat 0 and the other styles
  in the rest, and talks to the Python trainer over a pipe. The reward is the big blinds won
  when a hand ends. The first network (mix2) took 6 million decisions in two
  [runs](training.md#the-first-network), about fifteen minutes on a laptop; os1 trained 12 million more with opponent statistics,
  os2 12 million more against cons, about 35 minutes each, and the one built in now (os3d)
  went through four more rounds aimed at Slumbot (see
  [Opponent statistics](training.md#opponent-statistics), [A con](training.md#a-con-tight-then-bluffing) and
  [os3](training.md#os3-an-opponent-that-calls-and-folds-about-right)).
- **Playing**: the trained network is built into `thserver`, `thbot` and `thmatch`
  (`rl_model_data.cpp`); C++ runs it directly, so playing needs no Python.

How it got there, version by version, with every measurement: [training.md](training.md).
