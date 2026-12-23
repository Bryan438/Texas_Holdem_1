// All-in: once nobody can bet any more the hands are turned up, and the rest
// of the board comes a street at a time.
#include <string>
#include <vector>
#include "test_framework.h"
#include "table_harness.h"
#include "stats.h"

namespace {

table_config slowly(int ms = 2000){
  table_config c = quiet_config();
  c.disconnect_grace_seconds = 30;
  c.runout_ms = ms;
  return c;
}

struct slow_table: harness{
  explicit slow_table(int players) : harness(players, slowly()){}
  json state(int seat){ return last(client(seat), "state"); }
  void wait(int ms){ now += ms; t.tick(); }
  // Everyone in turn puts in everything they have.
  void all_in(){
    for(int guard = 0; guard < 20 && t.get_turn() >= 0; guard++){
      int s = t.get_turn();
      if(state(s)["actions"]["raise"].is_object()) act(s, "raise", t.seat(s).round_bet + t.seat(s).stack);
      else act(s, "call");
    }
  }
  int events(int seat, const std::string& kind){
    int n = 0;
    for(const json& m : out.got[client(seat)]) n += m["type"] == "event" && m.value("kind", "") == kind;
    return n;
  }
};

}

TEST(all_in_shows_the_hands_and_deals_a_street_at_a_time){
  slow_table h(2);
  h.start();
  h.all_in();
  CHECK(h.t.get_stage() == PREFLOP);
  CHECK_EQ(h.t.get_turn(), -1);
  CHECK_EQ(h.events(0, "runout"), 1);
  for(int viewer : {0, 1}){
    json st = h.state(viewer);
    CHECK(st["seats"][0]["cards"].is_array() && st["seats"][1]["cards"].is_array());
    CHECK(!st["seats"][0].contains("hand"));          // nothing to name before the flop
    CHECK_EQ(st["board"].size(), 0);
    CHECK(!st.contains("result") && !st.contains("actions"));
    CHECK(st["turn_time_left"].is_null());
    CHECK_EQ(st.value("pot", 0), 400);
  }

  std::vector<int> boards = {3, 4, 5};
  for(int cards : boards){
    h.wait(1999);
    CHECK(h.t.board_size() < cards);
    h.wait(1);
    CHECK_EQ(h.t.board_size(), cards);
    json st = h.state(0);
    CHECK_EQ((int)st["board"].size(), cards);
    CHECK(st["seats"][1]["hand"].is_string());        // what each hand makes so far
    CHECK(!st.contains("result"));
    // Nobody has anything to say in the meantime.
    h.act(0, "check");
    CHECK(h.last(harness::client(0), "error").value("code", "") == "not_your_turn");
  }
  CHECK(h.t.get_stage() == RIVER);
  h.wait(2000);
  CHECK(h.t.get_stage() == WAITING);
  CHECK(h.state(0).contains("result"));
  CHECK_EQ(h.total_chips(), 400);
  CHECK(check_hand(h.t.last_hand()) == "");
  h.wait(60000);
  CHECK(h.t.get_stage() == WAITING);
}

TEST(all_in_on_the_river_needs_no_waiting){
  slow_table h(2);
  h.start();
  while(h.t.get_stage() != RIVER){
    int s = h.t.get_turn();
    h.act(s, h.state(s)["actions"].value("check", false) ? "check" : "call");
  }
  h.all_in();
  CHECK(h.t.get_stage() == WAITING);
  CHECK_EQ(h.events(0, "runout"), 0);
  CHECK_EQ(h.total_chips(), 400);
}

// The part of a bet that nobody could match goes back before the cards come,
// so that the pot on the table is the one that is played for.
TEST(all_in_gives_the_uncalled_bet_back_first){
  slow_table h(2);
  h.t.set_stack(1, 50);
  h.start();
  h.all_in();
  json st = h.state(1);
  CHECK_EQ(st.value("pot", 0), 100);
  CHECK_EQ(st["seats"][0].value("stack", 0), 150);
  CHECK_EQ(st["seats"][0].value("bet", 0), 50);
  CHECK_EQ(st.value("current_bet", 0), 50);
  CHECK(st["seats"][0]["status"] == "active");       // not all-in: 150 behind
  CHECK(st["seats"][1]["status"] == "allin");
  CHECK_EQ(h.events(1, "uncalled"), 1);
  for(int i = 0; i < 4; i++) h.wait(2000);
  CHECK(h.t.get_stage() == WAITING);
  CHECK_EQ(h.events(1, "uncalled"), 1);              // once
  CHECK_EQ(h.t.last_hand()["returned"].size(), 1);
  CHECK_EQ(h.t.last_hand()["returned"][0].value("amount", 0), 150);
  CHECK_EQ(h.t.last_hand().value("pot", 0), 100);
  CHECK_EQ(h.total_chips(), 250);
  CHECK(check_hand(h.t.last_hand()) == "");
}

// While two players can still bet, no hand is shown; the folded ones never are.
TEST(hands_stay_hidden_while_anyone_can_still_bet){
  slow_table h(4);
  h.t.set_stack(3, 20);
  h.start();                                         // dealer 0, SB 1, BB 2, seat 3 first
  h.act(3, "raise", 20);                             // all-in
  h.act(0, "call");
  h.act(1, "call");
  h.act(2, "fold");
  CHECK(h.t.get_stage() == FLOP);
  CHECK_EQ(h.t.get_turn(), 1);
  CHECK(h.state(0)["seats"][3]["cards"].is_null());
  CHECK(h.state(0)["seats"][1]["cards"].is_null());
  h.wait(10000);
  CHECK(h.t.get_stage() == FLOP);                    // it is up to them, not to the clock
  h.all_in();
  CHECK_EQ(h.t.get_turn(), -1);
  json seats = h.state(0)["seats"];
  CHECK(seats[1]["cards"].is_array() && seats[3]["cards"].is_array());
  CHECK(seats[2]["cards"].is_null() && !seats[2].contains("hand"));
  h.wait(2000);
  h.wait(2000);
  h.wait(2000);
  CHECK(h.t.get_stage() == WAITING);
  CHECK(h.state(0)["seats"][2]["cards"].is_null());
  CHECK_EQ(h.total_chips(), 620);
  CHECK(check_hand(h.t.last_hand()) == "");
}

// The chips are in: getting up, being sent away or losing the connection
// folds nobody now, not even a player who has chips left.
TEST(nobody_folds_while_the_board_is_dealt_out){
  slow_table h(3);
  h.t.set_stack(1, 50);
  h.t.set_stack(2, 80);
  h.start();
  h.all_in();
  CHECK_EQ(h.t.seat(0).stack, 120);                  // covered both
  CHECK(!h.t.seat(0).all_in);
  h.t.on_disconnect(harness::client(0));
  json seat = h.state(1)["seats"][0];
  CHECK(seat.value("in_hand", false) && !seat.contains("reconnect_in") && seat["cards"].is_array());
  CHECK(!h.last(harness::client(1), "event").contains("grace"));
  h.send(harness::client(2), {{"type", "leave"}});
  CHECK(h.t.seat(2).in_hand);
  h.wait(2000);
  h.send(harness::client(1), {{"type", "leave"}});
  for(int i = 0; i < 3; i++) h.wait(2000);
  CHECK(h.t.get_stage() == WAITING);
  const json& hand = h.t.last_hand();
  CHECK_EQ(hand["showdown"].size(), 3);
  for(const json& a : hand["actions"]) CHECK(a["action"] != "fold");
  CHECK(check_hand(hand) == "");
  CHECK_EQ(h.t.seat_count(), 1);                     // the two who left are gone, with their chips
}

TEST(ending_the_game_stops_the_deal){
  slow_table h(1);
  h.t.on_connect(harness::client(1));
  h.send(harness::client(1), {{"type", "join"}, {"name", "Robo"}, {"bot", true}});
  h.start();
  h.all_in();
  h.wait(2000);
  CHECK(h.t.get_stage() == FLOP);
  h.send(harness::client(0), {{"type", "new_game"}});
  CHECK(h.t.get_stage() == WAITING);
  CHECK_EQ(h.t.seat(0).stack, 200);
  h.wait(10000);
  CHECK(h.t.get_stage() == WAITING);
  CHECK_EQ(h.t.board_size(), 0);
  h.start();
  CHECK(h.t.get_stage() == PREFLOP);
  CHECK(h.t.get_turn() >= 0);
  CHECK(h.state(0)["seats"][1]["cards"].is_null());  // face down again
}
