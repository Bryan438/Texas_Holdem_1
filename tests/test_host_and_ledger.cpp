// Who runs the table (the host), and chips that stay with a person for the
// whole game: leaving and coming back, buying in again, the standings.
#include <string>
#include "test_framework.h"
#include "table_harness.h"

namespace {

struct hosted: harness{
  explicit hosted(int players = 3, table_config config = quiet_config()) : harness(players, config){}
  json state(int c){ return last(c, "state"); }
  std::string error_code(int c){ return last(c, "error").value("code", ""); }
  bool got_kind(int c, const std::string& kind){
    for(const json& m : out.got[c]){
      if(m["type"] == "event" && m.value("kind", "") == kind) return true;
    }
    return false;
  }
  int seat_named(const std::string& name){
    for(int i = 0; i < t.seat_count(); i++){
      if(t.seat(i).name == name) return i;
    }
    return -1;
  }
  std::string host_name(int c){
    json st = state(c);
    int h = st.value("host", -1);
    return h < 0 ? "" : st["seats"][h].value("name", "");
  }
  void vote(int c, bool agree){ send(c, {{"type", "vote"}, {"agree", agree}}); }
  // Move chips from P1 to P0 between hands, as if P0 had won them.
  void p0_takes_from_p1(int amount){
    t.set_stack(0, t.seat(0).stack + amount);
    t.set_stack(1, t.seat(1).stack - amount);
  }
};

}

// ---------------------------------------------------------------- the host

TEST(the_first_person_is_the_host_and_only_they_deal){
  hosted h;
  CHECK(h.host_name(harness::client(2)) == "P0");
  CHECK(h.state(harness::client(0))["seats"][0].value("host", false) == false);   // told by "host", not per seat
  CHECK(h.got_kind(harness::client(0), "host"));
  h.send(harness::client(1), {{"type", "start"}});
  CHECK(h.error_code(harness::client(1)) == "not_host");
  CHECK(h.last(harness::client(1), "error").value("message", "").find("P0") != std::string::npos);
  CHECK(h.t.get_stage() == WAITING);
  h.send(harness::client(1), {{"type", "add_bot"}});
  CHECK(h.error_code(harness::client(1)) == "not_host");
  CHECK_EQ(h.t.seat_count(), 3);
  h.start();
  CHECK(h.t.get_stage() == PREFLOP);
}

TEST(a_bot_that_sits_down_first_is_not_the_host){
  hosted h(0);
  h.t.on_connect(201);
  h.send(201, {{"type", "join"}, {"name", "Robo"}, {"bot", true}});
  CHECK(h.state(201).value("host", 0) == -1);
  h.join(301, "Ann");
  CHECK(h.host_name(301) == "Ann");
}

TEST(with_only_bots_at_the_table_anyone_may_deal){
  hosted h(0);
  for(int c : {201, 202}){
    h.t.on_connect(c);
    h.send(c, {{"type", "join"}, {"name", "Robo" + std::to_string(c)}, {"bot", true}});
  }
  h.send(201, {{"type", "start"}});
  CHECK(h.t.get_stage() == PREFLOP);
}

TEST(the_host_hands_over_on_leaving_or_staying_away){
  table_config c = quiet_config();
  c.disconnect_grace_seconds = 30;
  hosted h(3, c);
  h.send(harness::client(0), {{"type", "leave"}});
  CHECK(h.host_name(harness::client(1)) == "P1");

  // A reload keeps the host; staying away hands over.
  h.t.on_disconnect(harness::client(1));
  h.now += 5000;
  h.t.tick();
  CHECK(h.host_name(harness::client(2)) == "P1");
  h.join(harness::client(1), "P1", h.token_of(harness::client(1)));
  CHECK(h.host_name(harness::client(2)) == "P1");
  h.t.on_disconnect(harness::client(1));
  h.now += 30000;
  h.t.tick();
  CHECK(h.host_name(harness::client(2)) == "P2");
  h.send(harness::client(2), {{"type", "start"}});
  CHECK(h.error_code(harness::client(2)) == "not_enough_players");   // allowed, but P1 is away
}

TEST(the_host_removes_a_player_or_a_bot_from_the_page){
  hosted h;
  h.send(harness::client(0), {{"type", "add_bot"}, {"style", "calling"}});
  int bot = h.seat_named("Calling 1");
  CHECK(bot >= 0);
  h.send(harness::client(1), {{"type", "kick"}, {"seat", 2}});
  CHECK(h.error_code(harness::client(1)) == "not_host");
  h.send(harness::client(0), {{"type", "kick"}, {"seat", 0}});
  CHECK(h.error_code(harness::client(0)) == "kick_self");
  h.send(harness::client(0), {{"type", "kick"}, {"seat", 9}});
  CHECK(h.error_code(harness::client(0)) == "bad_seat");

  // A bot between hands goes at once.
  h.send(harness::client(0), {{"type", "kick"}, {"seat", bot}});
  CHECK(h.seat_named("Calling 1") < 0);

  // A person in the middle of a hand folds, and goes when it is over.
  h.start();
  h.send(harness::client(0), {{"type", "kick"}, {"seat", 2}});
  json left = h.last(harness::client(2), "left");
  CHECK(left.value("reason", "") == "kicked");
  CHECK(left.value("by", "") == "P0");
  CHECK(h.got_event(harness::client(1), "P2 was removed by P0"));
  h.play_out();
  CHECK(h.t.get_stage() == WAITING);
  CHECK(h.seat_named("P2") < 0);
}

TEST(a_removed_player_stays_out_until_the_host_lets_them_back){
  hosted h;
  h.p0_takes_from_p1(150);                         // P1 is down to 50
  std::string token = h.token_of(harness::client(1));
  CHECK(!h.state(harness::client(0)).contains("removed"));
  h.send(harness::client(0), {{"type", "kick"}, {"seat", 1}});
  CHECK(h.state(harness::client(0))["removed"] == json::array({"P1"}));
  CHECK(!h.state(harness::client(2)).contains("removed"));    // only the host is told
  h.join(harness::client(1), "P1", token);
  CHECK(h.error_code(harness::client(1)) == "removed");
  h.join(harness::client(1), "P1b", token);
  CHECK(h.error_code(harness::client(1)) == "removed");
  CHECK_EQ(h.t.seat_count(), 2);
  h.join(401, "P1");                               // the name is not free for others either
  CHECK(h.error_code(401) == "name_left");

  // A new game does not let them in, nor does anybody but the host.
  h.send(harness::client(0), {{"type", "end_game"}});
  h.vote(harness::client(2), true);
  CHECK_EQ(h.state(harness::client(0))["standings"].size(), 3);
  h.send(harness::client(0), {{"type", "new_game"}});
  h.join(harness::client(1), "P1", token);
  CHECK(h.error_code(harness::client(1)) == "removed");
  h.send(harness::client(2), {{"type", "unkick"}, {"name", "P1"}});
  CHECK(h.error_code(harness::client(2)) == "not_host");
  h.send(harness::client(0), {{"type", "unkick"}, {"name", "P7"}});
  CHECK(h.error_code(harness::client(0)) == "not_removed");
  h.send(harness::client(0), {{"type", "unkick"}});
  CHECK(h.error_code(harness::client(0)) == "not_removed");

  h.send(harness::client(0), {{"type", "unkick"}, {"name", "P1"}});
  CHECK(h.got_kind(harness::client(2), "unkicked"));
  CHECK(!h.state(harness::client(0)).contains("removed"));
  h.join(harness::client(1), "P1", token);
  CHECK(h.seat_named("P1") >= 0);
}

TEST(whoever_is_let_back_finds_their_chips){
  hosted h;
  h.p0_takes_from_p1(150);
  std::string token = h.token_of(harness::client(1));
  h.send(harness::client(0), {{"type", "kick"}, {"seat", 1}});
  // The host has gone, too: the next one can undo it as well.
  h.send(harness::client(0), {{"type", "leave"}});
  CHECK(h.state(harness::client(2))["removed"] == json::array({"P1"}));
  h.send(harness::client(2), {{"type", "unkick"}, {"name", "P1"}});
  h.join(harness::client(1), "P1", token);
  CHECK_EQ(h.t.seat(h.seat_named("P1")).stack, 50);
}

// However many come and go, or are sent away: the table does not grow with them.
TEST(a_table_keeps_the_latest_two_hundred_in_mind){
  hosted h;
  h.p0_takes_from_p1(150);
  std::string first = h.token_of(harness::client(1));
  h.send(harness::client(1), {{"type", "leave"}});
  auto visit = [&](const std::string& name, bool sent_away){
    h.join(400, name);
    std::string token = h.token_of(400);
    if(sent_away) h.send(harness::client(0), {{"type", "kick"}, {"seat", h.seat_named(name)}});
    else h.send(400, {{"type", "leave"}});
    h.out.got[400].clear();
    return token;
  };
  for(int i = 1; i < 200; i++) visit("Q" + std::to_string(i), false);
  h.join(harness::client(1), "P1", first);
  CHECK_EQ(h.t.seat(h.seat_named("P1")).stack, 50);          // among the latest 200: still known
  h.send(harness::client(1), {{"type", "leave"}});
  for(int i = 1; i <= 200; i++) visit("R" + std::to_string(i), false);
  h.join(harness::client(1), "P1", first);
  CHECK_EQ(h.t.seat(h.seat_named("P1")).stack, 200);         // not any more: starts like anybody else

  std::string token;
  for(int i = 1; i <= 230; i++) token = visit("S" + std::to_string(i), true);
  json names = h.state(harness::client(0))["removed"];
  CHECK_EQ(names.size(), 200);
  CHECK(names.front() == "S31" && names.back() == "S230");
  h.join(400, "S230", token);
  CHECK(h.error_code(400) == "removed");
}

// In the middle of a hand the seat is still there, but it is not theirs any more.
TEST(a_player_removed_during_a_hand_cannot_take_the_seat_back){
  hosted h;
  h.start();
  std::string token = h.token_of(harness::client(2));
  h.send(harness::client(0), {{"type", "kick"}, {"seat", 2}});
  CHECK(h.seat_named("P2") >= 0);
  CHECK(!h.t.holds_place("P2", token));
  h.join(harness::client(2), "P2", token);
  CHECK(h.error_code(harness::client(2)) == "removed");
  // Let back at once: the chips are still in the seat.
  h.send(harness::client(0), {{"type", "unkick"}, {"name", "P2"}});
  h.join(harness::client(2), "P2", token);
  CHECK(h.last(harness::client(2), "welcome").value("name", "") == "P2");
  h.play_out();
  CHECK(h.seat_named("P2") >= 0);
}

// The house's own bots have no one behind them who might come back.
TEST(sending_a_bot_away_keeps_nobody_out){
  hosted h;
  h.send(harness::client(0), {{"type", "add_bot"}, {"style", "calling"}});
  h.send(harness::client(0), {{"type", "kick"}, {"seat", h.seat_named("Calling 1")}});
  CHECK(!h.state(harness::client(0)).contains("removed"));
  h.send(harness::client(0), {{"type", "add_bot"}, {"style", "calling"}});
  CHECK(h.seat_named("Calling 1") >= 0);
}

// ---------------------------------------------------------------- chips that stay with you

TEST(leaving_and_coming_back_brings_the_chips_back){
  hosted h;
  h.p0_takes_from_p1(150);                         // P1 is down to 50
  std::string token = h.token_of(harness::client(1));
  h.send(harness::client(1), {{"type", "leave"}});
  CHECK(h.seat_named("P1") < 0);

  // Somebody else cannot take the name, or the chips with it.
  h.join(401, "P1");
  CHECK(h.error_code(401) == "name_left");
  // A new name is a new player: a fresh buy-in, counted as such.
  h.join(402, "P1b");
  CHECK_EQ(h.t.seat(h.seat_named("P1b")).stack, 200);

  h.join(harness::client(1), "P1", token);
  int back = h.seat_named("P1");
  CHECK(back >= 0);
  CHECK_EQ(h.t.seat(back).stack, 50);
  CHECK(h.got_event(harness::client(0), "P1 is back with 50 chips"));
  CHECK(h.token_of(harness::client(1)) == token);
}

TEST(standings_count_those_who_left){
  hosted h;
  h.p0_takes_from_p1(150);
  h.send(harness::client(1), {{"type", "leave"}});
  h.send(harness::client(0), {{"type", "end_game"}});
  h.vote(harness::client(2), true);
  json standings = h.state(harness::client(0))["standings"];
  CHECK_EQ(standings.size(), 3);
  CHECK(standings[0].value("name", "") == "P0");
  CHECK_EQ(standings[0].value("net", 0), 150);
  json last = standings[2];
  CHECK(last.value("name", "") == "P1");
  CHECK(last.value("left", false) == true);
  CHECK_EQ(last.value("net", 0), -150);
  CHECK_EQ(last.value("stack", 0), 50);

  // A new game: everyone starts again, and the names are free.
  h.send(harness::client(0), {{"type", "new_game"}});
  h.join(401, "P1");
  CHECK_EQ(h.t.seat(h.seat_named("P1")).stack, 200);
}

TEST(a_disconnected_players_seat_given_away_keeps_their_chips){
  hosted h(12);                                    // a full table
  h.p0_takes_from_p1(120);
  std::string token = h.token_of(harness::client(1));
  h.t.on_disconnect(harness::client(1));
  h.join(401, "New");                              // takes the seat of the one who is gone
  CHECK(h.seat_named("P1") < 0);
  h.send(401, {{"type", "leave"}});
  h.join(harness::client(1), "P1", token);
  CHECK_EQ(h.t.seat(h.seat_named("P1")).stack, 80);
}

// The default: ten minutes away and the seat is free.
TEST(a_seat_is_freed_after_ten_minutes_away_and_the_chips_are_kept){
  hosted h;
  h.p0_takes_from_p1(120);
  std::string token = h.token_of(harness::client(1));
  h.t.on_disconnect(harness::client(1));
  h.now += 599 * 1000;
  h.t.tick();
  CHECK(h.seat_named("P1") >= 0);
  h.now += 1000;
  h.t.tick();
  CHECK(h.seat_named("P1") < 0);
  CHECK_EQ(h.t.seat_count(), 2);
  CHECK(h.got_kind(harness::client(0), "seat_freed"));
  CHECK_EQ(h.state(harness::client(0))["seats"].size(), 2);   // everyone sees it go
  CHECK_EQ(h.state(harness::client(2)).value("you", -1), 1);  // P2 moved up a seat

  h.join(401, "P1");                               // still nobody else's name or chips
  CHECK(h.error_code(401) == "name_left");
  h.join(harness::client(1), "P1", token);
  CHECK_EQ(h.t.seat(h.seat_named("P1")).stack, 80);
}

TEST(coming_back_in_time_keeps_the_seat_and_starts_the_wait_again){
  hosted h;
  std::string token = h.token_of(harness::client(1));
  h.t.on_disconnect(harness::client(1));
  h.now += 500 * 1000;
  h.t.tick();
  h.join(harness::client(1), "P1", token);
  h.now += 3600 * 1000;                            // here, however long: nothing happens
  h.t.tick();
  CHECK_EQ(h.seat_named("P1"), 1);
  h.t.on_disconnect(harness::client(1));
  h.now += 500 * 1000;
  h.t.tick();
  CHECK_EQ(h.seat_named("P1"), 1);
  h.now += 100 * 1000;
  h.t.tick();
  CHECK(h.seat_named("P1") < 0);
}

TEST(a_seat_is_freed_only_once_the_hand_is_over){
  table_config c = quiet_config(0);                // no turn limit: the hand can last
  hosted h(4, c);
  h.start();
  int gone = h.t.get_turn();
  std::string name = h.t.seat(gone).name;
  h.t.on_disconnect(harness::client(gone));        // folds, the others play on
  h.now += 3600 * 1000;
  h.t.tick();
  CHECK(h.t.get_stage() != WAITING);
  CHECK_EQ(h.t.seat_count(), 4);
  h.play_out();
  h.t.tick();
  CHECK_EQ(h.t.seat_count(), 3);
  CHECK(h.seat_named(name) < 0);
  CHECK_EQ(h.total_chips(), 600);                  // they had put nothing in
  h.send(harness::client(h.t.seat(0).socket - 101), {{"type", "start"}});
  CHECK(h.t.get_stage() != WAITING);               // and the next hand is dealt
}

TEST(freeing_seats_leaves_bots_alone_and_can_be_turned_off){
  hosted h(2);
  h.send(harness::client(0), {{"type", "add_bot"}, {"style", "rules"}});
  h.now += 3600 * 1000;
  h.t.tick();
  CHECK_EQ(h.t.seat_count(), 3);                   // the bot has no connection, but is here

  table_config c = quiet_config();
  c.seat_hold_seconds = 0;
  hosted never(2, c);
  never.t.on_disconnect(harness::client(1));
  never.now += 24 * 3600 * 1000LL;
  never.t.tick();
  CHECK_EQ(never.t.seat_count(), 2);
}

TEST(a_seat_is_never_freed_before_the_time_to_come_back_is_up){
  table_config c = quiet_config();
  c.disconnect_grace_seconds = 60;
  c.seat_hold_seconds = 10;
  hosted h(3, c);
  h.t.on_disconnect(harness::client(1));
  h.now += 59 * 1000;
  h.t.tick();
  CHECK_EQ(h.t.seat_count(), 3);
  h.now += 1000;
  h.t.tick();
  CHECK_EQ(h.t.seat_count(), 2);
}

TEST(buying_in_again_only_when_out_of_chips_and_counted){
  hosted h(2);
  h.send(harness::client(1), {{"type", "rebuy"}});
  CHECK(h.error_code(harness::client(1)) == "has_chips");
  h.p0_takes_from_p1(200);
  h.send(harness::client(1), {{"type", "rebuy"}});
  CHECK_EQ(h.t.seat(1).stack, 200);
  CHECK_EQ(h.t.seat(1).buy_in, 400);
  CHECK_EQ(h.state(harness::client(0))["seats"][1].value("rebuys", 0), 1);
  CHECK(h.got_event(harness::client(0), "P1 buys in again for 200 chips"));
  h.send(harness::client(0), {{"type", "end_game"}});
  h.vote(harness::client(1), true);
  json standings = h.state(harness::client(0))["standings"];
  CHECK_EQ(standings[1].value("net", 0), -200);    // still 200 down: the rebuy is not a win
  h.send(harness::client(1), {{"type", "rebuy"}});
  CHECK(h.error_code(harness::client(1)) == "game_over");
}

// ---------------------------------------------------------------- people who do not respond

// A phone that went from Wi-Fi to 4G: the server still believes in the old connection.
TEST(a_new_connection_with_the_token_takes_the_seat_over){
  hosted h;
  h.start();
  int turn = h.t.get_turn();
  std::string name = h.t.seat(turn).name;
  std::string token = h.token_of(harness::client(turn));
  json cards = h.state(harness::client(turn))["seats"][turn]["cards"];

  h.join(401, name);                                          // someone else is still refused
  CHECK(h.error_code(401) == "name_taken");
  h.join(402, name, "wrong");
  CHECK(h.error_code(402) == "name_taken");

  h.join(403, name, token);
  CHECK_EQ(h.t.seat_of(403), turn);
  CHECK_EQ(h.t.seat_count(), 3);
  CHECK(h.state(403)["seats"][turn]["cards"] == cards);       // the same hand goes on
  CHECK(h.last(harness::client(turn), "left").value("reason", "") == "replaced");
  h.t.on_disconnect(harness::client(turn));                   // the old one ends at last: no matter
  CHECK(h.t.seat(turn).connected);
  h.send(403, {{"type", "action"}, {"action", "call"}});
  CHECK(h.t.get_turn() != turn);
}

TEST(running_out_of_time_twice_in_a_row_sits_a_person_out){
  hosted h(3, quiet_config(30));
  auto time_out = [&h]{ h.now += 30 * 1000; h.t.tick(); };
  h.start();                                                  // P0 deals and acts first
  CHECK_EQ(h.t.get_turn(), 0);
  h.act(0, "call");
  time_out();                                                 // P1, small blind: folds
  CHECK_EQ(h.t.seat(1).timeouts, 1);
  CHECK(!h.t.seat(1).idle);
  h.play_out();
  h.start();                                                  // hand 2: P1 deals and acts first
  CHECK_EQ(h.t.get_turn(), 1);
  time_out();
  CHECK(h.t.seat(1).idle);
  CHECK(h.got_kind(harness::client(0), "idle"));
  h.play_out();
  CHECK(h.state(harness::client(0))["seats"][1].value("status", "") == "idle");

  int chips = h.t.seat(1).stack;
  h.start();                                                  // hand 3 goes on without P1
  CHECK(!h.t.seat(1).dealt);
  CHECK(h.state(harness::client(0))["seats"][1].value("status", "") == "idle");
  h.play_out();
  CHECK_EQ(h.t.seat(1).stack, chips);                         // no blinds either

  h.send(harness::client(1), {{"type", "back"}});
  CHECK(!h.t.seat(1).idle);
  CHECK(h.got_kind(harness::client(0), "back"));
  CHECK(h.last(harness::client(1), "error").is_null());
  h.start();
  CHECK(h.t.seat(1).dealt);
}

TEST(doing_anything_starts_the_count_again_and_brings_a_person_back){
  hosted h(3, quiet_config(30));
  h.start();
  h.now += 30 * 1000;
  h.t.tick();                                                 // P0 runs out of time
  CHECK_EQ(h.t.seat(0).timeouts, 1);
  h.send(harness::client(0), {{"type", "chat"}, {"text", "sorry"}});
  CHECK_EQ(h.t.seat(0).timeouts, 0);
  h.now += 30 * 1000;
  h.t.tick();                                                 // P1 folds too: P2 wins
  h.start();
  h.now += 30 * 1000;
  h.t.tick();
  CHECK(h.t.seat(1).idle);
  h.send(harness::client(1), {{"type", "chat"}, {"text", "here"}});
  CHECK(!h.t.seat(1).idle);
}

// Checked on the flop, away on the turn: the river does not wait for them.
TEST(a_hand_does_not_wait_for_someone_sitting_out){
  hosted h(2, quiet_config(30));
  h.start();
  h.act(0, "call");
  h.act(1, "check");                                          // the flop: P1 first
  h.now += 30 * 1000;
  h.t.tick();
  h.act(0, "check");                                          // the turn
  h.now += 30 * 1000;
  h.t.tick();
  CHECK(h.t.seat(1).idle);
  h.act(0, "check");                                          // the river
  CHECK_EQ(h.t.get_turn(), 1);
  CHECK(h.state(harness::client(0))["seats"][1].value("status", "") == "active");   // cards still in play
  CHECK(h.state(harness::client(0))["seats"][1].value("idle", false));
  h.t.tick();                                                 // no time passes
  CHECK_EQ(h.t.get_turn(), 0);
  h.act(0, "check");
  CHECK(h.t.get_stage() == WAITING);
  CHECK_EQ(h.total_chips(), 400);
}

TEST(bots_that_run_out_of_time_are_still_dealt_in){
  hosted h(2, quiet_config(30));
  h.send(501, {{"type", "join"}, {"name", "Slow"}, {"bot", true}});
  for(int hand = 0; hand < 4; hand++){
    h.start();
    for(int guard = 0; guard < 50 && h.t.get_stage() != WAITING; guard++){
      int s = h.t.get_turn();
      if(s == 2){
        h.now += 30 * 1000;
        h.t.tick();
      }
      else{
        h.act(s, h.t.get_current_bet() > h.t.seat(s).round_bet ? "call" : "check");
      }
    }
  }
  CHECK(h.t.seat(2).dealt);
  CHECK(!h.t.seat(2).idle);
}

TEST(someone_sitting_out_is_no_host_and_holds_up_no_vote){
  hosted h(3, quiet_config(30));
  h.start();
  h.act(0, "call");
  h.act(1, "call");
  h.act(2, "check");
  for(int street = 0; street < 2; street++){                  // P0, the host, sleeps through two streets
    h.act(1, "check");
    h.act(2, "check");
    h.now += 30 * 1000;
    h.t.tick();
  }
  CHECK(h.t.seat(0).idle);
  CHECK(h.host_name(harness::client(1)) == "P1");
  h.send(harness::client(1), {{"type", "end_game"}});
  h.vote(harness::client(2), true);                           // P0 is not asked
  CHECK(h.state(harness::client(1)).value("game_over", false));
}

TEST(anyone_may_deal_when_the_host_does_nothing_for_a_minute){
  hosted h;
  h.now += 59 * 1000;
  h.t.tick();
  h.send(harness::client(1), {{"type", "start"}});
  CHECK(h.error_code(harness::client(1)) == "not_host");
  CHECK(!h.state(harness::client(1)).value("host_idle", true));
  h.now += 1000;
  h.t.tick();
  CHECK(h.state(harness::client(1)).value("host_idle", false));   // the pages hear about it
  h.send(harness::client(1), {{"type", "start"}});
  CHECK(h.t.get_stage() == PREFLOP);
  CHECK(h.host_name(harness::client(2)) == "P1");
  CHECK(h.got_kind(harness::client(2), "host_taken"));
  CHECK(!h.state(harness::client(2)).value("host_idle", true));
}

TEST(a_host_who_does_something_or_has_nobody_waiting_stays_host){
  hosted h(2);
  h.now += 50 * 1000;
  h.send(harness::client(0), {{"type", "chat"}, {"text", "one moment"}});
  h.now += 50 * 1000;
  h.t.tick();
  h.send(harness::client(1), {{"type", "start"}});
  CHECK(h.error_code(harness::client(1)) == "not_host");

  hosted alone(1);
  alone.now += 3600 * 1000;
  alone.t.tick();
  CHECK(!alone.state(harness::client(0)).value("host_idle", true));
  alone.join(401, "New");                                     // the host gets a moment to notice them
  alone.send(401, {{"type", "start"}});
  CHECK(alone.error_code(401) == "not_host");

  h.start();                                                  // during a hand nobody waits for the host
  h.now += 3600 * 1000;
  CHECK(!h.state(harness::client(1)).value("host_idle", true));
  h.play_out();
  h.send(harness::client(1), {{"type", "start"}});
  CHECK(h.t.get_stage() == WAITING);                          // the minute starts when the hand ends

  h.send(501, {{"type", "join"}, {"name", "Robo"}, {"bot", true}});
  h.now += 60 * 1000;
  h.send(501, {{"type", "start"}});                           // a bot does not take over
  CHECK(h.error_code(501) == "not_host");
}
