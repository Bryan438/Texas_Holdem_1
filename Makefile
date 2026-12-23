CXX ?= c++
CXXFLAGS = -std=c++17 -Wall -g -O2 -pthread

# The game itself; the server adds the network (transport.cpp) on top.
CORE = card.cpp deck_of_card.cpp player.cpp table.cpp hand_evaluator.cpp pot_calculator.cpp
BOT = bot.cpp equity.cpp rl_policy.cpp rl_model_data.cpp opponent_stats.cpp
SRCS = $(CORE) lobby.cpp transport.cpp websocket.cpp
OBJS = $(SRCS:.cpp=.o)
HEADERS = $(wildcard *.h)

all: thserver thstats thbot thmatch thenv thdecide

# The server plays the bots that a page adds, so it carries the bot code too.
thserver: controller.o $(OBJS) $(BOT:.cpp=.o)
	$(CXX) $(CXXFLAGS) -o $@ $^

# Reads the hand history the server writes and prints per-player stats.
thstats: thstats.o stats.o
	$(CXX) $(CXXFLAGS) -o $@ $^

# A bot that joins a running server like a player.
thbot: thbot.o $(BOT:.cpp=.o) card.o hand_evaluator.o
	$(CXX) $(CXXFLAGS) -o $@ $^

# Bots against bots on a table in one process: how strong is each style?
thmatch: thmatch.o match.o $(BOT:.cpp=.o) stats.o $(CORE:.cpp=.o)
	$(CXX) $(CXXFLAGS) -o $@ $^

# Tables for rl/train.py to train the learned bot on.
thenv: thenv.o rl_env.o $(BOT:.cpp=.o) $(CORE:.cpp=.o)
	$(CXX) $(CXXFLAGS) -o $@ $^

# A bot as a filter (state in, move out) for playing it elsewhere: rl/slumbot.py.
thdecide: thdecide.o $(BOT:.cpp=.o) card.o hand_evaluator.o
	$(CXX) $(CXXFLAGS) -o $@ $^

# json.hpp is large: only these depend on it.
JSON_OBJS = table.o lobby.o stats.o thstats.o bot.o match.o thbot.o thmatch.o \
            rl_policy.o rl_model_data.o rl_env.o thenv.o opponent_stats.o thdecide.o
$(JSON_OBJS): %.o: %.cpp $(HEADERS) third_party/json.hpp
	$(CXX) $(CXXFLAGS) -c $<

%.o: %.cpp $(HEADERS)
	$(CXX) $(CXXFLAGS) -c $<

# Tests build with AddressSanitizer + UBSan so memory bugs fail loudly. Every file has
# an object of its own in tests/obj, so `make -j4 test` compiles four at a time.
TEST_FLAGS = $(CXXFLAGS) -I. -fsanitize=address,undefined -fno-omit-frame-pointer
TESTED = $(SRCS) stats.cpp $(BOT) match.cpp rl_env.cpp
TEST_OBJS = $(patsubst %.cpp,tests/obj/%.o,$(TESTED) $(wildcard tests/*.cpp))

$(TEST_OBJS): tests/obj/%.o: %.cpp $(HEADERS) $(wildcard tests/*.h) third_party/json.hpp tests/obj/flags
	@mkdir -p $(@D)
	$(CXX) $(TEST_FLAGS) -c -o $@ $<

# Written only when the compiler or the flags change: then everything is compiled again.
tests/obj/flags: FORCE
	@mkdir -p $(@D)
	@test "$$(cat $@ 2>/dev/null)" = '$(CXX) $(TEST_FLAGS)' || echo '$(CXX) $(TEST_FLAGS)' > $@

tests/run_tests: $(TEST_OBJS)
	$(CXX) $(TEST_FLAGS) -o $@ $^

# `make -j4 test` runs these parts at the same time: each of the slowest tests, and all
# the others together. No test can be left out: a test not listed here is one of the
# others. Part of a test's name is enough, as long as it fits that test only.
SLOW_TESTS = rl_built_in_model bot_match_every_style bot_rules_beats bot_equity_beats
TEST_PARTS = test-others $(SLOW_TESTS:%=test-%)

# -k: when one part fails, the others still run.
test: tests/run_tests
	@$(MAKE) --no-print-directory -k $(TEST_PARTS)
	@echo "All tests passed"

test-others: tests/run_tests
	./tests/run_tests --except $(SLOW_TESTS)

$(SLOW_TESTS:%=test-%): test-%: tests/run_tests
	./tests/run_tests $*

# The web client's logic and translations. Needs Node 18 or newer, nothing else.
test-web:
	node --test web/tests/*.test.js

clean:
	rm -f *.o thserver thstats thbot thmatch thenv thdecide tests/run_tests
	rm -rf tests/obj

.PHONY: all test $(TEST_PARTS) test-web clean FORCE
