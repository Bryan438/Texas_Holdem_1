# How the learned bot was trained

The log of how the `rl` style came to play as it does: what was tried, what it measured, and
what did not work. What the network sees and can do is in [bots.md](bots.md#a-bot-that-learns).
All results are in big blinds won per 100 hands (bb/100) with a 95% interval.

| Network | Trained on from | Decisions | What was new |
|---|---|---|---|
| [mix2](#the-first-network) | | 6 million | the first one, against the four fixed bots |
| [sp](#self-play-and-how-exploitable-a-network-is) | mix2 | 12 million | its own earlier versions as opponents |
| [lg1](#self-play-and-how-exploitable-a-network-is) | mix2 | 12 million | networks trained to exploit it as opponents, too |
| [os1](#opponent-statistics) | mix2 | 12 million | statistics on each opponent |
| [os2](#a-con-tight-then-bluffing) | os1 | 12 million | opponents who play tight, then bluff |
| [os3](#os3-an-opponent-that-calls-and-folds-about-right) | os2 | 12 million | opponents that call and fold about right; deeper stacks |
| os3b | os3 | 8 million | the exploiter of os3 as an opponent |
| os3c | os3 | 10 million | the exploiters of os3 and os3b |
| **os3d**, built in now | os3c | 10 million | the exploiters of os3c as well |
| [os4](#os4-a-sparring-partner-that-imitates-slumbot) | os3d | 10 million | a network that imitates Slumbot as an opponent; no better, so not built in |

## The first network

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

## Self-play, and how exploitable a network is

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

## Opponent statistics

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

## A con: tight, then bluffing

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

## Against Slumbot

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

## os3: an opponent that calls and folds about right

Two new test opponents (see [Bots](bots.md)): `reader`, which calls down a player whose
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
  the 6,000 after them lost 51 ± 47. With the luck of the cards
  [taken off](#taking-the-luck-of-the-cards-off) it is 46 ± 34: a clear loss, and no better
  than `equity`. It is probably better than os2 against Slumbot, but a difference of 96 ± 105
  does not prove it.
- Its bets are no longer called by better hands: about even over 1,156 such showdowns
  (-0.1 bb each), where os2 lost 7 bb each. It bluffs less, so Slumbot folds less (half the
  hands against 56% for os2).
- Calling Slumbot's bets looks like the leak in the table (-6.1 bb each over 1,287 calls), and
  this page used to say so, but it is not one: most of those chips were in the pot already.
  In the same hands, folding to the last bet would have lost 7.8 bb each.
- It hardly ever folds before the flop: 13 times in 8,000 hands (every small blind played,
  50% raised). Slumbot's raises are nearly all min-raises, so the price is low. On the
  button the weaker half of its hands may lose a little more than folding them would, but
  2,000 such hands do not show it (-0.5 ± 0.7 bb each).
- os3 alone was not enough: it stopped calling (89 calls to showdown against 228) but bet
  into Slumbot's calls with weak hands (-3,660). Plugging one hole opened another each round
  (folds too much, bluffs too much); adding every exploiter to the pool, both kinds at once,
  is what settled it.
- At our tables os3d beats os2 by 105 (150 at 200 big blinds) and every other version and
  exploiter; it ties os1. It wins less than os2 from lg1 (+70 against +190), which plays
  looser. Its statistics now help against fast cons (+720 with, +689 without), where os2's
  hurt (+510 against +642).

## Taking the luck of the cards off

Most of the error in the results against Slumbot is the deal. The logs hold both players'
cards, so a good part of that luck can be measured. For every hand: how strong the two
starting hands were compared with the average, and for the flop, the turn and the river how
much the new cards changed our chance of winning, times the pot at that moment. In the long
run these add up to nothing however either side plays, so taking a multiple of them off the
result makes the error smaller and leaves the average alone. The multiples come from a
regression over the same hands: about 3.2, 2.7 and 1.9 for the flop, turn and river, more
than 1 because good cards also win what goes into the pot later.

| Against Slumbot, bb/100 | Hands | Result | Luck of the cards off |
|---|---|---|---|
| os3d | 8,000 | -36.1 ± 43.0 | **-46.4 ± 33.8** |
| [os4](#os4-a-sparring-partner-that-imitates-slumbot) | 10,002 | -55.9 ± 41.6 | -58.2 ± 32.1 |
| os3c | 2,000 | -37.6 ± 89.4 | -35.0 ± 69.8 |
| os3 | 2,000 | -101.7 ± 109.8 | -60.7 ± 94.0 |
| os2 | 2,000 | -131.9 ± 95.8 | -118.1 ± 80.7 |
| os2, statistics off | 2,000 | -223.4 ± 129.8 | -193.7 ± 105.4 |
| `equity` | 2,000 | -36.6 ± 36.5 | -23.0 ± 21.5 |

The same error now takes nearly 40% fewer hands (±34 after 8,000 instead of 12,800).

## os4: a sparring partner that imitates Slumbot

More of the same training had stopped paying: from os2 to os3d the training result of a run
no longer rose between its start and its end. What the pool lacked was an opponent that plays
like Slumbot, and the logs contain one: 18,000 hands with Slumbot's cards, in which it made
60,502 decisions.

The imitator (`models/slumbot-clone.txt`) sees the 37 numbers about the spot, not the
statistics, has two layers of 96, and learned in about ten seconds to give the move Slumbot
made. That works because Slumbot nearly always bets half the pot or the pot, two of our own
five moves. In hands it has not seen it names Slumbot's move 76% of the time. It is weaker
than Slumbot and knows only heads-up play (it wins 81 from `calling`, where os3d wins 2,400),
so it is not a bot to put at a table. But os2, os3, os3c and os3d all lose to it at 200 big
blinds.

os4 trained on from os3d with the imitator as about a quarter of its opponents, in 13 minutes.
`os4-trial` is a first try of 3 million decisions:

```bash
C=models/slumbot-clone.txt; A=$C; for i in {2..14}; do A=$A,$C; done
.venv/bin/python train.py --self-play --start-from models/os3d.pt \
    --pool-anchor $A,models/os4-trial.txt,models/os3d.txt,models/os3c.txt,models/os3.txt,models/os2.txt,models/os1.txt,models/exploit-os3.txt,models/exploit2-os3.txt,models/exploit-os3b.txt,models/exploit2-os3b.txt,models/exploit1-os3c.txt,models/exploit2-os3c.txt,models/exploit-os1.txt,models/exploit-mix2.txt \
    --pool-dir models/pool-os4 --opponents equity:3,rules:1,calling:1,random:1,bluff:1,reader:1,lag:2,rl:18 \
    --players 2,2,2,2,2,2,3,4,6 --session 200 --switch 25 --con 15 --chips 200,400 \
    --total-timesteps 10000000 --learning-rate 2e-4 --out models/os4
```

| Heads-up, bb/100 | os4 | os3d (built in) |
|---|---|---|
| **vs Slumbot** (os4 10,002 hands, os3d 8,000) | **-55.9 ± 41.6** | -36.1 ± 43.0 |
| the same, luck of the cards off | **-58.2 ± 32.1** | -46.4 ± 33.8 |
| vs the imitator, 200 big blinds | +17.0 ± 11.7 | -14.2 ± 7.9 |
| vs the imitator, 100 big blinds | +8.4 ± 11.6 | -9.7 ± 8.5 |
| vs a bigger imitator (256 a layer) it never trained against, 200 big blinds | +18.6 ± 15.8 | -16.5 ± 10.9 |
| vs both, taught os4's hands against Slumbot as well, 200 big blinds | -3.4 ± 7.7 | -25.1 ± 7.3 |
| vs os3d | +53.2 ± 22.0 | |
| vs os3d, 200 big blinds | +2.3 ± 30.1 | |
| what its own exploiters win (seeds 1, 2) | -49, -39 (they lose) | -40, -29 (they lose) |
| vs os2 | +124.3 ± 22.8 | +104.9 ± 19.0 |
| vs os2, 200 big blinds | +152.3 ± 32.5 | +149.8 ± 24.9 |
| vs os1 | +119.2 ± 25.9 | +4.9 ± 24.9 |
| vs mix2 | +212.7 ± 11.6 | +173.0 ± 9.7 |
| vs lg1 | +25.8 ± 15.1 | +69.6 ± 13.6 |
| vs `equity` | +50.8 ± 8.1 | +60.0 ± 7.2 |
| vs `rules` | +41.0 ± 5.7 | +47.8 ± 5.4 |
| vs `lag` | +112.6 ± 20.3 | +110.6 ± 18.4 |
| vs `lag`, 200 big blinds | +146.3 ± 27.2 | +106.7 ± 23.1 |
| vs `reader` | +121.2 ± 20.9 | +103.1 ± 18.8 |
| con every 50: the bluffing hands | +822.3 ± 54.9 | +719.9 ± 52.6 |
| the same, statistics off | +626.1 ± 48.4 | +689.1 ± 51.2 |
| vs `random` | +946.8 ± 77.4 | +978.1 ± 75.5 |
| at a table with `equity`, `rules` and `calling` | +2055.2 ± 123.7 | +2050.5 ± 123.9 |

How the hands against Slumbot ended:

| Share of the hands, bb/100 | os3d | os4 | Change |
|---|---|---|---|
| Slumbot folded | 51%, +184.7 | 60%, +223.0 | +38 ± 13 |
| we bet last, Slumbot called | 14%, -1.4 | 13%, -48.7 | -47 ± 33 |
| Slumbot bet last, we called | 16%, -97.5 | 8%, -75.4 | +22 ± 46 |
| we folded | 19%, -121.9 | 19%, -154.8 | -33 ± 13 |

- os4 is **not better against Slumbot**: the difference is -12 ± 47 with the luck of the cards
  off. A gain of up to 35 could hide in that error, but nothing points to one, so os3d stays
  built in.
- It plays another style, not a better one. It raises its first move on the button 77% of the
  time (os3d 48%) and 43% in the big blind (9%). Slumbot folds more often, but os4's called
  bets now lose 3.8 bb each (os3d's 0.1) and it gives up bigger pots.
- Part of what it learned were gaps in the imitator. On average the imitator had Slumbot
  right: in these new hands it names 79% of the moves, and it folds, calls and bets about as
  often as Slumbot in every kind of spot. But taught these hands as well, it no longer loses
  to os4: +17.6 ± 9.4 for os4 becomes -3.4 ± 7.7 (both sizes together).
- Among our own networks os4 beats os3d at 100 big blinds and is even with it at 200. Its
  exploiters find nothing. One result is clearly worse: it wins 26 from lg1, which plays
  loosely, instead of 70. The others are better or within the error.
- Another round could use the imitator that knows os4's hands, and so on, each time closing
  the gaps the last network found. The measuring is what limits this: 10,000 hands take two
  and a half hours, and comparing two networks played that long shows a difference only if it
  is above about 45.
