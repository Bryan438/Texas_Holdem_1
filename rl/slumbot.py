"""Play a bot of ours against Slumbot (slumbot.com), a strong heads-up bot that
offers an API for testing other bots against it.

Slumbot deals and runs the game; this program turns each spot into the state
message our server would send (so the bot sees what it would see at our
table), asks ../thdecide for the move, and sends it. After each hand thdecide
is told what happened, so the bot keeps statistics on Slumbot as it would on
anyone else.

    python3 slumbot.py --hands 2000                     # the built-in network
    python3 slumbot.py --hands 2000 --model models/os1.txt --log models/slumbot/os1.jsonl
    python3 slumbot.py --hands 1000 --style equity --log models/slumbot/equity.jsonl
    python3 slumbot.py --summary models/slumbot/os2.jsonl

The rules are Slumbot's: heads-up, blinds 50/100, every hand starts with 200
big blinds (our own tables use 100). You start in the big blind and the
positions alternate, so play an even number of hands. Every hand is appended
to --log as one JSON line; running again with the same log carries on from
where it stopped (the token is kept in the log).

Needs only the Python standard library. Plays without an account; one request
at a time.
"""
import argparse
import json
import math
import os
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
API = "https://slumbot.com/slumbot/api/"
SMALL_BLIND, BIG_BLIND, STACK = 50, 100, 20000
STAGES = ["preflop", "flop", "turn", "river"]


def tls_context():
    """Certificates to check slumbot.com with. The python.org installer for macOS
    ships none of its own ("Install Certificates.command" adds them); then use
    certifi if it is installed, or the system's bundle."""
    context = ssl.create_default_context()
    if context.cert_store_stats()["x509_ca"] == 0:
        try:
            import certifi
            context.load_verify_locations(certifi.where())
        except ImportError:
            for bundle in ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"):
                if os.path.exists(bundle):
                    context.load_verify_locations(bundle)
                    break
    return context


TLS = tls_context()
US, THEM = "us", "slumbot"   # names our bot sees; it keeps its statistics by name


def post(endpoint, body, tries=10):
    """One request to the API; network trouble is retried with a growing pause
    (up to a minute, about five minutes in all)."""
    data = json.dumps(body).encode()
    for attempt in range(tries):
        try:
            request = urllib.request.Request(API + endpoint, data=data,
                                             headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(request, timeout=30, context=TLS) as response:
                reply = json.loads(response.read())
            if "error_msg" in reply:
                raise RuntimeError(f"Slumbot: {reply['error_msg']}")
            return reply
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt == tries - 1:
                raise
            wait = min(60, 2 ** attempt)
            print(f"  network trouble ({error}); trying again in {wait} s", file=sys.stderr)
            time.sleep(wait)


def replay(action):
    """Replays an action string such as "b200c/kb400". Positions: 1 is the
    small blind (the button), first to act before the flop; 0 the big blind,
    first after. Returns where the hand stands."""
    s = {
        "street": 0,
        "to_act": 1,
        "bet": {1: SMALL_BLIND, 0: BIG_BLIND},      # put in this street
        "total": {1: SMALL_BLIND, 0: BIG_BLIND},    # put in this hand
        "street_to": BIG_BLIND,                     # the bet to match on this street
        "last_size": BIG_BLIND - SMALL_BLIND,       # the last bet or raise, for the minimum raise
        "events": [],                               # (street, position, action, chips put in)
        "folded": None,
    }
    i = 0
    while i < len(action):
        c = action[i]
        pos = s["to_act"]
        if c == "/":
            s["street"] += 1
            s["bet"] = {0: 0, 1: 0}
            s["street_to"] = 0
            s["last_size"] = 0
            s["to_act"] = 0
            i += 1
        elif c == "k":
            s["events"].append((s["street"], pos, "check", 0))
            s["to_act"] = 1 - pos
            i += 1
        elif c == "c":
            put = s["street_to"] - s["bet"][pos]
            s["bet"][pos] += put
            s["total"][pos] += put
            s["events"].append((s["street"], pos, "call", put))
            s["to_act"] = 1 - pos
            i += 1
        elif c == "f":
            s["events"].append((s["street"], pos, "fold", 0))
            s["folded"] = pos
            i += 1
        elif c == "b":
            j = i + 1
            while j < len(action) and action[j].isdigit():
                j += 1
            to = int(action[i + 1:j])
            raised = s["street"] == 0 or any(e[0] == s["street"] and e[2] in ("bet", "raise")
                                             for e in s["events"])
            put = to - s["bet"][pos]
            s["last_size"] = to - s["street_to"]
            s["street_to"] = to
            s["bet"][pos] = to
            s["total"][pos] += put
            s["events"].append((s["street"], pos, "raise" if raised else "bet", put))
            s["to_act"] = 1 - pos
            i = j
        else:
            raise ValueError(f"unexpected {c!r} in action {action!r}")
    return s


def state_for(s, me, hole, board):
    """The state message our server would send us (seat 0) on our turn."""
    them = 1 - me
    stack = STACK - s["total"][me]
    to_call = s["street_to"] - s["bet"][me]
    actions = {"fold": True, "check": to_call == 0, "call": min(to_call, stack) if to_call > 0 else 0}
    if stack > to_call:
        most = s["bet"][me] + stack
        least = s["street_to"] + max(s["last_size"], BIG_BLIND)
        actions["raise"] = {"min": min(least, most), "max": most}
    else:
        actions["raise"] = None

    def seat(index, pos, name, cards):
        left = STACK - s["total"][pos]
        return {"seat": index, "name": name, "stack": left, "bet": s["bet"][pos],
                "total_bet": s["total"][pos], "status": "allin" if left == 0 else "active", "cards": cards}

    button = 0 if me == 1 else 1     # heads-up the small blind is the dealer
    return {
        "type": "state", "stage": STAGES[s["street"]], "you": 0,
        "dealer": button, "small_blind": button, "big_blind": 1 - button,
        "pot": s["total"][0] + s["total"][1], "current_bet": s["street_to"],
        "blinds": [SMALL_BLIND, BIG_BLIND], "board": board,
        "seats": [seat(0, me, US, hole), seat(1, them, THEM, None)],
        "actions": actions,
    }, actions


def move_to_incr(move, actions):
    kind = move.get("action")
    if kind == "fold":
        return "k" if actions["check"] else "f"
    if kind == "check" or (kind == "call" and actions["check"]):
        return "k"
    if kind == "raise" and actions["raise"]:
        amount = max(actions["raise"]["min"], min(int(move["amount"]), actions["raise"]["max"]))
        return f"b{amount}"
    return "c" if not actions["check"] else "k"


def summary_for(s, me):
    """The finished hand as a hand_summary, for the bot's statistics."""
    name = {me: US, 1 - me: THEM}
    actions = [{"street": "preflop", "name": name[1], "action": "small_blind", "amount": SMALL_BLIND},
               {"street": "preflop", "name": name[0], "action": "big_blind", "amount": BIG_BLIND}]
    for street, pos, kind, put in s["events"]:
        actions.append({"street": STAGES[street], "name": name[pos], "action": kind, "amount": put})
    return {"type": "hand_summary", "players": [{"name": US, "seat": 0}, {"name": THEM, "seat": 1}],
            "actions": actions}


class Bot:
    """../thdecide, kept running for the whole session."""
    def __init__(self, args):
        binary = os.path.join(HERE, "..", "thdecide")
        if not os.path.exists(binary):
            raise SystemExit(f"{binary} not found: run `make` in the repository first")
        command = [binary, "--seed", str(args.seed), "--style", args.style]
        if args.model:
            command += ["--model", args.model]
        if args.no_reads:
            command += ["--no-reads"]
        self.proc = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)

    def ask(self, message):
        self.proc.stdin.write(json.dumps(message) + "\n")
        self.proc.stdin.flush()
        reply = json.loads(self.proc.stdout.readline())
        if "error" in reply:
            raise RuntimeError(f"thdecide: {reply['error']}")
        return reply


def play_hand(token, bot, pause):
    reply = post("new_hand", {"token": token} if token else {})
    while True:
        token = reply.get("token", token)
        action = reply.get("action", "")
        me = reply["client_pos"]
        s = replay(action)
        if reply.get("winnings") is not None:
            bot.ask(summary_for(s, me))
            return token, {"client_pos": me, "hole_cards": reply.get("hole_cards"),
                           "bot_hole_cards": reply.get("bot_hole_cards"), "board": reply.get("board"),
                           "action": action, "winnings": reply["winnings"],
                           "check": expected_on_fold(s, me)}
        if s["to_act"] != me:
            raise RuntimeError(f"not our turn after {action!r} (we are {me})")
        state, actions = state_for(s, me, reply["hole_cards"], reply.get("board", []))
        incr = move_to_incr(bot.ask(state), actions)
        time.sleep(pause)
        reply = post("act", {"token": token, "incr": incr})


def expected_on_fold(s, me):
    """What we won when the hand ended in a fold (None at a showdown): checks
    that we read the action string the way Slumbot meant it."""
    if s["folded"] is None:
        return None
    return s["total"][1 - me] if s["folded"] != me else -s["total"][me]


def report(hands, title):
    if not hands:
        print(f"{title}: no hands yet")
        return
    won = [h["winnings"] / BIG_BLIND for h in hands]
    n = len(won)
    mean = sum(won) / n
    spread = math.sqrt(sum((w - mean) ** 2 for w in won) / max(1, n - 1))
    by_pos = {pos: [h["winnings"] / BIG_BLIND for h in hands if h["client_pos"] == pos] for pos in (0, 1)}
    parts = [f"{title}: {n} hands, {sum(won):+.0f} bb, {100 * mean:+.1f} bb/100 "
             f"(+/- {196 * spread / math.sqrt(n):.1f})"]
    for pos, label in ((1, "on the button"), (0, "in the big blind")):
        if by_pos[pos]:
            parts.append(f"{label} {100 * sum(by_pos[pos]) / len(by_pos[pos]):+.0f}")
    print(", ".join(parts))


def load_log(path):
    hands, token = [], None
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                if line.strip():
                    entry = json.loads(line)
                    token = entry.get("token", token)
                    hands.append(entry)
    return hands, token


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--hands", type=int, default=100, help="hands to play in all (default 100)")
    parser.add_argument("--style", default="rl", help="which of our bots plays (default rl, the network)")
    parser.add_argument("--model", help="the network to play with (default: the one built into thdecide)")
    parser.add_argument("--no-reads", action="store_true", help="the bot keeps no statistics on Slumbot")
    parser.add_argument("--log", default=os.path.join(HERE, "models", "slumbot", "os2.jsonl"),
                        help="every hand is appended here; running again carries on")
    parser.add_argument("--pause", type=float, default=0.1, help="seconds between requests (default 0.1)")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--summary", metavar="LOG", help="only print the result of a log")
    args = parser.parse_args()

    if args.summary:
        hands, _ = load_log(args.summary)
        report(hands, os.path.basename(args.summary))
        return

    os.makedirs(os.path.dirname(os.path.abspath(args.log)), exist_ok=True)
    hands, token = load_log(args.log)
    bot = Bot(args)
    # A carried-on run starts with no statistics: feed the bot the hands it already played.
    for h in hands:
        bot.ask(summary_for(replay(h["action"]), h["client_pos"]))
    mismatches = sum(1 for h in hands if h.get("check") is not None and h["check"] != h["winnings"])
    with open(args.log, "a") as log:
        failures = 0
        while len(hands) < args.hands:
            try:
                token, hand = play_hand(token, bot, args.pause)
                failures = 0
            except (urllib.error.URLError, TimeoutError, ConnectionError, RuntimeError) as error:
                # The hand in progress is lost (it is not logged); the next one starts afresh.
                failures += 1
                if failures >= 5:
                    raise
                print(f"  hand {len(hands) + 1} given up ({error}); a new one in 30 s", file=sys.stderr)
                time.sleep(30)
                continue
            hand["token"] = token
            hands.append(hand)
            if hand["check"] is not None and hand["check"] != hand["winnings"]:
                mismatches += 1
                print(f"  hand {len(hands)}: we worked out {hand['check']}, Slumbot says {hand['winnings']}"
                      f" ({hand['action']})", file=sys.stderr)
            log.write(json.dumps(hand) + "\n")
            log.flush()
            if len(hands) % 50 == 0 or len(hands) == args.hands:
                report(hands, os.path.basename(args.log))
            time.sleep(args.pause)
    if mismatches:
        print(f"{mismatches} hands ended differently from how we read them: check replay()", file=sys.stderr)


if __name__ == "__main__":
    main()
