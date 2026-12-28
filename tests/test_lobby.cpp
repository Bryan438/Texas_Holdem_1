// Several tables behind one server: the list, opening tables, sitting down
// at one (with a password for a private one), getting up, closing.
#include <ctime>
#include <string>
#include "test_framework.h"
#include "table_harness.h"
#include "lobby.h"
#include "text.h"

namespace {

struct hall{
  fake_sender out;
  int64_t now = 0;
  std::map<int, std::string> from;     // connection -> the address it comes from
  lobby l;
  explicit hall(lobby_limits limits = lobby_limits())
    : l(&out, quiet_config(), limits, [this]{ return now; }){
    l.set_address_of([this](int c){ return from.count(c) ? from[c] : ""; });
  }

  void connect(int c, const std::string& address = ""){
    from[c] = address;
    l.on_connect(c);
  }
  void send(int c, const json& msg){ l.on_message(c, msg.dump()); }
  json last(int c, const std::string& type){
    std::vector<json>& msgs = out.got[c];
    for(auto it = msgs.rbegin(); it != msgs.rend(); ++it){
      if((*it)["type"] == type) return *it;
    }
    return json();
  }
  std::string error_code(int c){ return last(c, "error").value("code", ""); }
  int count(int c, const std::string& type){
    int n = 0;
    for(const json& m : out.got[c]) n += m["type"] == type;
    return n;
  }
  json tables(int c){ return last(c, "lobby")["tables"]; }
  int create(int c, const json& extra = json::object()){
    json msg = {{"type", "create_table"}, {"name", "Friday"}};
    msg.update(extra);
    int before = count(c, "table_created");
    send(c, msg);
    return count(c, "table_created") > before ? last(c, "table_created").value("table", -1) : -1;
  }
  void join(int c, const std::string& name, int table = 0, const std::string& password = ""){
    json msg = {{"type", "join"}, {"name", name}};
    if(table > 0) msg["table"] = table;
    if(!password.empty()) msg["password"] = password;
    send(c, msg);
  }
  // Seconds in which nobody does anything, as the server lives through them.
  void wait(int seconds){
    l.tick();
    now += seconds * 1000LL;
    l.tick();
  }
  // Ann (connection 1) and Bob (2) sit down there and play a hand: Ann, who is
  // first to act, folds, so that Bob has a chip more than she.
  void play_a_hand(int table){
    join(1, "Ann", table);
    join(2, "Bob", table);
    send(1, {{"type", "start"}});
    send(l.find(table)->get_turn() == 0 ? 1 : 2, {{"type", "action"}, {"action", "fold"}});
  }
};

}

TEST(a_connection_starts_in_the_lobby_with_the_main_table){
  hall h;
  h.connect(1);
  CHECK(h.last(1, "hello").value("lobby", false));
  json tables = h.tables(1);
  CHECK_EQ(tables.size(), 1);
  CHECK(tables[0].value("main", false));
  CHECK_EQ(tables[0].value("id", 0), lobby::MAIN);
  CHECK(tables[0]["blinds"] == json({1, 2}));
  CHECK_EQ(tables[0].value("people", -1), 0);
  CHECK(h.last(1, "lobby").value("can_create", false));
  h.send(1, {{"type", "start"}});
  CHECK(h.error_code(1) == "join_first");
}

TEST(join_without_a_table_sits_at_the_main_one){
  // Older clients and thbot know nothing of tables.
  hall h;
  h.connect(1);
  h.join(1, "Ann");
  CHECK_EQ(h.l.table_of(1), lobby::MAIN);
  CHECK(!h.last(1, "welcome").is_null());
  CHECK_EQ(h.l.find(lobby::MAIN)->seat_count(), 1);
}

TEST(the_list_tells_people_and_bots_apart){
  hall h;
  h.connect(1);
  h.connect(2);
  h.connect(9);
  h.join(1, "Ann");
  h.join(2, "Bob");
  h.send(1, {{"type", "add_bot"}, {"style", "calling"}, {"count", 2}});
  auto list = [&]{ h.send(9, {{"type", "list_tables"}}); return h.tables(9)[0]; };
  CHECK_EQ(list().value("people", -1), 2);
  CHECK_EQ(list().value("bots", -1), 2);
  CHECK_EQ(list().value("seats", -1), 4);
  // Someone who gets up in the middle of a hand still has the seat until it is
  // over, but is neither a person at the table nor a bot.
  h.send(1, {{"type", "start"}});
  h.send(2, {{"type", "leave"}});
  CHECK_EQ(list().value("people", -1), 1);
  CHECK_EQ(list().value("bots", -1), 2);
  CHECK_EQ(list().value("seats", -1), 4);
}

TEST(opening_a_table_with_its_own_blinds_and_chips){
  hall h;
  h.connect(1);
  h.connect(2);
  int id = h.create(1, {{"blinds", {2, 5}}, {"chips", 1000}});
  CHECK(id > lobby::MAIN);
  CHECK_EQ(h.l.table_of(1), -1);                 // opening is not sitting down
  json t = h.tables(2)[1];                       // everyone in the lobby sees it
  CHECK(t.value("name", "") == "Friday");
  CHECK(t["blinds"] == json({2, 5}));
  CHECK_EQ(t.value("chips", 0), 1000);
  CHECK(!t.value("private", true));

  h.join(1, "Ann", id);
  CHECK_EQ(h.l.table_of(1), id);
  CHECK_EQ(h.l.find(id)->seat(0).stack, 1000);
  CHECK(h.l.find(id)->host_name() == "Ann");
  CHECK_EQ(h.tables(2)[1].value("people", 0), 1);
  CHECK(h.tables(2)[1].value("host", "") == "Ann");

  // Default chips: 100 big blinds.
  int other = h.create(2, {{"blinds", {5, 10}}});
  CHECK_EQ(h.l.find(other)->settings().starting_stack, 1000);
}

TEST(opening_a_table_checks_what_it_is_given){
  lobby_limits small;
  small.max_tables = 2;
  hall h(small);
  h.connect(1);
  h.send(1, {{"type", "create_table"}, {"name", ""}});
  CHECK(h.error_code(1) == "table_name");
  h.create(1, {{"blinds", {3, 6}}});
  CHECK(h.error_code(1) == "bad_blinds");
  h.create(1, {{"chips", 10}});
  CHECK(h.error_code(1) == "bad_chips");
  h.create(1, {{"password", std::string(40, 'x')}});
  CHECK(h.error_code(1) == "bad_password");
  CHECK_EQ(h.l.table_count(), 1);
  CHECK(h.create(1) > 0);
  CHECK(!h.last(1, "lobby").value("can_create", true));
  h.create(1);
  CHECK(h.error_code(1) == "lobby_full");
  CHECK_EQ(h.l.table_count(), 2);
}

TEST(a_private_table_needs_its_password){
  hall h;
  h.connect(1);
  int id = h.create(1, {{"password", "sesame"}});
  CHECK(h.tables(1)[1].value("private", false));
  CHECK(h.tables(1)[1].dump().find("sesame") == std::string::npos);   // never shown
  h.join(1, "Ann", id);
  CHECK(h.error_code(1) == "bad_password");
  h.join(1, "Ann", id, "open");
  CHECK(h.error_code(1) == "bad_password");
  CHECK_EQ(h.l.table_of(1), -1);
  h.join(1, "Ann", id, "sesame");
  CHECK_EQ(h.l.table_of(1), id);
}

// Characters count, not bytes: a Chinese one takes three.
TEST(names_and_passwords_may_be_chinese){
  auto times = [](const std::string& text, int n){
    std::string all;
    for(int i = 0; i < n; i++) all += text;
    return all;
  };
  hall h;
  h.connect(1);
  h.create(1, {{"name", times("\u724c", 25)}});
  CHECK(h.error_code(1) == "table_name");
  h.create(1, {{"password", times("\u5bc6", 33)}});
  CHECK(h.error_code(1) == "bad_password");
  std::string password = times("\u5bc6", 32);
  int id = h.create(1, {{"name", times("\u724c", 24)}, {"password", password}});
  CHECK(id > 0);
  h.join(1, times("\u5f20", 25), id, password);
  CHECK(h.error_code(1) == "name_invalid");
  h.join(1, times("\u5f20", 24), id, password);
  CHECK_EQ(h.l.table_of(1), id);
  // Neither list of the server's console is cut short by them.
  CHECK(h.l.roster().find(times("\u5f20", 24)) != std::string::npos);
  CHECK(h.l.list().find("[private]\n") != std::string::npos);

  h.connect(2);
  h.join(2, "   ");
  CHECK(h.error_code(2) == "name_invalid");
  h.join(2, "a\x7f");
  CHECK(h.error_code(2) == "name_invalid");
  h.join(2, "a\xC2\x9B");                        // a control character of two bytes
  CHECK(h.error_code(2) == "name_invalid");
  h.join(2, "  Zo\u00eb  ");
  CHECK(h.last(2, "welcome").value("name", "") == "Zo\u00eb");
}

// What nobody can see is not part of a name.
TEST(names_hold_only_what_can_be_seen){
  auto cleaned = [](std::string name){ return clean_name(name) ? name : "(refused)"; };
  CHECK(cleaned("Bob\u200b") == "Bob");                // a space of no width
  CHECK(cleaned("\ufeffB\u00ado\u2060b") == "Bob");
  CHECK(cleaned("Bob\u202e") == "Bob");                // would turn round what is written after it
  CHECK(cleaned(" Bob \u3000\u00a0 Ray ") == "Bob Ray");
  for(const char* nothing : {"", "  ", "\u200b", "\u3000", "\u2800", "\u3164", "\u200d\ufe0f"}){
    CHECK(cleaned(nothing) == "(refused)");
  }
  CHECK(cleaned("a\tb") == "(refused)");
  // Whole characters go through as they are, those made of several parts too.
  for(const char* name : {"\u5f20\u4f1f", "Zo\u00eb", "\u2764\ufe0f", "\U0001f468\u200d\U0001f469\u200d\U0001f467", "O'Neil"}){
    CHECK(cleaned(name) == name);
  }
}

// Two players who look the same to everybody else: which one is it?
TEST(nobody_can_sit_down_under_a_name_that_looks_like_somebody_elses){
  hall h;
  for(int c = 1; c <= 9; c++) h.connect(c);
  h.join(1, "Bob");
  std::string token = h.last(1, "welcome").value("token", "");
  int c = 2;
  for(const char* name : {"Bob\u200b", "Bob\u200d", "B\u043eb", "\u0412ob", " Bob\u3000"}){
    h.join(c, name);
    CHECK(h.error_code(c) == "name_taken" || h.error_code(c) == "name_reserved");
    CHECK_EQ(h.l.table_of(c), -1);
    c++;
  }
  h.join(7, "bob");                                    // looks different: fine
  CHECK_EQ(h.l.table_of(7), lobby::MAIN);
  h.join(8, "B0b");
  CHECK_EQ(h.l.table_of(8), lobby::MAIN);
  // The same after Bob has got up: his chips wait under that name.
  h.send(1, {{"type", "leave"}});
  h.join(9, "B\u043eb");
  CHECK(h.error_code(9) == "name_left");
  h.send(1, {{"type", "join"}, {"name", "Bob\u200b"}, {"token", token}});
  CHECK(h.last(1, "welcome").value("name", "") == "Bob");   // and it is his, however he types it
}

TEST(one_visitor_cannot_take_up_the_lobby){
  lobby_limits limits;
  limits.tables_per_visitor = 3;
  hall h(limits);
  h.connect(1, "1.2.3.4");
  h.connect(2, "1.2.3.4");
  h.connect(3, "5.6.7.8");
  h.connect(4);
  int first = h.create(1);
  CHECK(first > 0 && h.create(1) > 0 && h.create(2) > 0);
  CHECK_EQ(h.create(1), -1);
  CHECK(h.error_code(1) == "too_many_tables");
  CHECK_EQ(h.create(2), -1);                      // connecting again does not help
  CHECK(h.create(3) > 0);                         // others still can
  // With no address to go by, each connection stands for itself.
  for(int i = 0; i < 3; i++) CHECK(h.create(4) > 0);
  CHECK_EQ(h.create(4), -1);
  h.l.on_disconnect(4);
  h.connect(4);                                   // someone else, on the same number
  CHECK(h.create(4) > 0);

  // One of theirs closes: they may open another.
  h.join(1, "Ann", first);
  h.send(1, {{"type", "close_table"}});
  CHECK(h.create(1) > 0);
}

TEST(a_password_cannot_be_guessed_by_trying){
  hall h;
  h.now = 1000;
  h.connect(1, "1.2.3.4");
  h.connect(2, "6.6.6.6");
  h.connect(3, "6.6.6.6");
  int id = h.create(1, {{"password", "4821"}});
  int own = h.create(2, {{"password", "x"}});
  for(int i = 0; i < 5; i++){
    h.join(2, "Eve", id, "482" + std::to_string(i + 2));
    CHECK(h.error_code(2) == "bad_password");
    h.now += 1000;
  }
  h.join(2, "Eve", id, "4821");                   // the right one, but too late
  CHECK(h.error_code(2) == "password_wait");
  CHECK_EQ(h.l.table_of(2), -1);
  h.join(3, "Eve", id, "4821");                   // nor on another connection
  CHECK(h.error_code(3) == "password_wait");
  h.join(1, "Ann", id, "4821");                   // everyone else comes in
  CHECK_EQ(h.l.table_of(1), id);

  // A minute after the first try there is room for one more, not for five.
  h.now += 55500;
  h.join(2, "Eve", id, "0000");
  CHECK(h.error_code(2) == "bad_password");
  h.join(2, "Eve", id, "0001");
  CHECK(h.error_code(2) == "password_wait");
  // No answer at all is not a try, and other tables without a password are open.
  h.join(2, "Eve", id);
  CHECK(h.error_code(2) == "bad_password");
  h.join(2, "Eve");
  CHECK_EQ(h.l.table_of(2), lobby::MAIN);
  h.send(2, {{"type", "leave"}});

  // The right password for a table of their own does not wipe the slate.
  h.now += 3600 * 1000;
  h.l.tick();
  for(int i = 0; i < 4; i++) h.join(2, "Eve", id, "111" + std::to_string(i));
  h.join(2, "Eve", own, "x");
  CHECK_EQ(h.l.table_of(2), own);
  h.send(2, {{"type", "leave"}});
  h.join(2, "Eve", id, "1114");
  h.join(2, "Eve", id, "1115");
  CHECK(h.error_code(2) == "password_wait");
}

// Two people behind one address: one guesses, the other lost the connection.
TEST(a_guesser_next_door_does_not_lock_a_player_out){
  hall h;
  for(int c = 1; c <= 4; c++) h.connect(c, "1.2.3.4");
  int id = h.create(1, {{"password", "4821"}});
  h.join(1, " Ann ", id, "4821");
  std::string token = h.last(1, "welcome").value("token", "");
  auto back = [&](int c, const std::string& name, const std::string& with){
    h.send(c, {{"type", "join"}, {"table", id}, {"name", name}, {"token", with}, {"password", "4821"}});
    return h.l.table_of(c) == id;
  };
  for(int i = 0; i < 5; i++) h.join(2, "Eve", id, "000" + std::to_string(i));
  h.l.on_disconnect(1);
  CHECK(!back(2, "Ann", ""));                     // a name alone opens nothing
  CHECK(!back(2, "Ann", std::string(token.size(), '0')));
  CHECK(!back(2, "Eve", token));
  CHECK(h.error_code(2) == "password_wait");
  CHECK(back(3, " Ann ", token));
  CHECK_EQ(h.l.find(id)->seat_count(), 1);
  // The same for someone who got up and comes back to their chips.
  h.send(3, {{"type", "leave"}});
  CHECK_EQ(h.l.table_of(3), -1);
  CHECK(back(4, "Ann", token));
}

// Such a message once overflowed the stack and took the whole server down.
TEST(a_message_nested_without_end_does_no_harm){
  hall h;
  h.connect(1);
  std::string deep = std::string(30000, '[') + std::string(30000, ']');
  h.l.on_message(1, "{\"type\":\"list_tables\",\"x\":" + deep + "}");
  h.l.on_message(1, "{\"type\":\"join\",\"name\":" + deep + "}");
  CHECK(h.error_code(1) == "name_invalid");
  h.l.on_message(1, "{\"type\":\"join\",\"name\":\"Ann\",\"token\":" + deep + ",\"x\":" + deep + "}");
  CHECK_EQ(h.l.table_of(1), lobby::MAIN);
  h.l.on_message(1, "{\"type\":\"chat\",\"text\":" + deep + "}");
  CHECK(h.error_code(1) == "chat_empty");
}

TEST(one_table_at_a_time_and_back_to_the_lobby_on_leaving){
  hall h;
  h.connect(1);
  int id = h.create(1);
  h.join(1, "Ann", id);
  h.send(1, {{"type", "create_table"}, {"name", "Two"}});
  CHECK(h.error_code(1) == "at_table");
  h.join(1, "Ann", lobby::MAIN);
  CHECK(h.error_code(1) == "already_seated");
  CHECK_EQ(h.l.table_of(1), id);

  int lists = h.count(1, "lobby");
  h.send(1, {{"type", "leave"}});
  CHECK(h.last(1, "left").value("reason", "") == "left");
  CHECK_EQ(h.l.table_of(1), -1);
  CHECK_EQ(h.count(1, "lobby"), lists + 1);      // the list again, to pick the next table
  h.join(1, "Ann", lobby::MAIN);
  CHECK_EQ(h.l.table_of(1), lobby::MAIN);
}

TEST(a_refused_join_stays_in_the_lobby){
  hall h;
  h.connect(1);
  h.connect(2);
  h.join(1, "Ann");
  h.join(2, "Ann");
  CHECK(h.error_code(2) == "name_taken");
  CHECK_EQ(h.l.table_of(2), -1);
  h.join(2, "Bob", 99);
  CHECK(h.error_code(2) == "no_table");
}

TEST(tables_play_on_their_own){
  hall h;
  for(int c = 1; c <= 4; c++) h.connect(c);
  int id = h.create(1);
  h.join(1, "Ann");
  h.join(2, "Bob");
  h.join(3, "Cat", id);
  h.join(4, "Dan", id);
  h.send(1, {{"type", "start"}});
  CHECK(h.l.find(lobby::MAIN)->get_stage() == PREFLOP);
  CHECK(h.l.find(id)->get_stage() == WAITING);
  // Messages from the other table never reach this one.
  CHECK(h.last(3, "state").value("hand", -1) == 0);
  h.send(3, {{"type", "start"}});
  CHECK(h.l.find(id)->get_stage() == PREFLOP);
  // A name may be used again at another table.
  h.connect(5);
  h.join(5, "Ann", id);
  CHECK_EQ(h.l.table_of(5), id);
}

TEST(a_dropped_connection_comes_back_to_its_seat){
  table_config c = quiet_config();
  hall h;
  h.connect(1);
  int id = h.create(1);
  h.join(1, "Ann", id);
  std::string token = h.last(1, "welcome").value("token", "");
  h.l.on_disconnect(1);
  CHECK_EQ(h.l.table_of(1), -1);
  CHECK_EQ(h.l.find(id)->seat_count(), 1);       // the seat waits
  h.connect(7);
  h.send(7, {{"type", "join"}, {"name", "Ann"}, {"table", id}, {"token", token}});
  CHECK_EQ(h.l.table_of(7), id);
  CHECK_EQ(h.l.find(id)->seat(0).socket, 7);
}

TEST(the_host_kicking_sends_the_player_back_to_the_lobby){
  hall h;
  h.connect(1);
  h.connect(2);
  int id = h.create(1);
  h.join(1, "Ann", id);
  h.join(2, "Bob", id);
  h.send(1, {{"type", "kick"}, {"seat", 1}});
  CHECK(h.last(2, "left").value("reason", "") == "kicked");
  CHECK_EQ(h.l.table_of(2), -1);
  CHECK(!h.last(2, "lobby").is_null());
}

// Someone the host sent away comes back the way people do: at once, with another
// name, from another browser, with the password they know.
TEST(whoever_was_sent_away_stays_out_until_the_host_lets_them_back){
  hall h;
  h.connect(1, "1.1.1.1");
  h.connect(2, "2.2.2.2");
  int id = h.create(1, {{"password", "owl"}});
  auto sit = [&](int c, const std::string& name, const std::string& device, const std::string& token){
    h.send(c, {{"type", "join"}, {"table", id}, {"name", name}, {"password", "owl"}, {"device", device}, {"token", token}});
    return h.l.table_of(c) == id;
  };
  CHECK(sit(1, "Ann", "a", ""));
  CHECK(sit(2, "Bob", "b", ""));
  std::string token = h.last(2, "welcome").value("token", "");
  h.send(1, {{"type", "kick"}, {"seat", 1}});
  CHECK(!sit(2, "Bob", "b", token));
  CHECK(h.error_code(2) == "removed");
  CHECK(!sit(2, "Rob", "b", ""));                  // another name
  CHECK(h.error_code(2) == "removed");
  CHECK(!sit(2, "Rob", "", ""));                   // another browser, from the same place
  CHECK(h.error_code(2) == "removed");
  h.connect(3, "3.3.3.3");
  CHECK(!sit(3, "Rob", "b", ""));                  // the same browser, from another place
  CHECK(!sit(3, "Bob", "", token));
  CHECK(h.error_code(3) == "removed");
  h.send(3, {{"type", "join"}, {"table", id}, {"name", "Bob"}, {"token", token}});
  CHECK(h.error_code(3) == "removed");             // not: "this table needs a password"
  // Where they say they come from themselves does not count.
  h.send(2, {{"type", "join"}, {"table", id}, {"name", "Rob"}, {"password", "owl"}, {"from", "9.9.9.9"}});
  CHECK(h.error_code(2) == "removed");
  CHECK(sit(3, "Cho", "c", ""));                   // somebody else altogether
  h.send(3, {{"type", "leave"}});
  CHECK(!sit(3, "Cho", "b", h.last(3, "welcome").value("token", "")));   // a name kept ready does not help
  CHECK(h.error_code(3) == "removed");
  CHECK(sit(3, "Cho", "c", h.last(3, "welcome").value("token", "")));
  h.join(2, "Bob", lobby::MAIN);
  CHECK_EQ(h.l.table_of(2), lobby::MAIN);          // only that one table
  h.send(2, {{"type", "leave"}});

  h.send(3, {{"type", "unkick"}, {"name", "Bob"}});
  CHECK(h.error_code(3) == "not_host");
  h.send(1, {{"type", "unkick"}, {"name", "Bob"}});
  CHECK(sit(2, "Bob", "b", token));
}

// Friends in one room have one address: sending one of them away must not keep
// out the others.
TEST(sending_someone_away_does_not_keep_out_the_people_beside_them){
  hall h;
  h.connect(1, "1.1.1.1");
  h.connect(2, "1.1.1.1");
  h.connect(3, "1.1.1.1");
  h.join(1, "Ann");
  h.join(2, "Bob");
  h.send(1, {{"type", "kick"}, {"seat", 1}});
  h.join(3, "Cho");
  CHECK_EQ(h.l.table_of(3), lobby::MAIN);
  // Dee is alone where she is. The one beside her had a seat already, and
  // comes back to it although her address is kept out from now on.
  h.connect(4, "4.4.4.4");
  h.join(4, "Dee");
  h.send(1, {{"type", "kick"}, {"seat", 2}});
  h.connect(5, "4.4.4.4");
  h.join(5, "Eva");
  CHECK(h.error_code(5) == "removed");
  std::string cho = h.last(3, "welcome").value("token", "");
  h.l.on_disconnect(3);
  h.connect(6, "4.4.4.4");
  h.send(6, {{"type", "join"}, {"name", "Cho"}, {"token", cho}});
  CHECK_EQ(h.l.table_of(6), lobby::MAIN);
}

// Whoever is host while they are away must not lock them out of their own table.
TEST(whoever_opened_a_table_always_gets_back_to_it){
  hall h;
  h.connect(1);
  h.connect(2);
  h.connect(3);
  int id = h.create(1);
  std::string key = h.last(1, "table_created").value("key", "");
  h.join(1, "Ann", id);
  h.join(2, "Mal", id);
  h.join(3, "Bob", id);
  std::string ann = h.last(1, "welcome").value("token", ""), bob = h.last(3, "welcome").value("token", "");
  h.send(1, {{"type", "leave"}});                  // the host is Mal now
  h.send(1, {{"type", "join"}, {"table", id}, {"name", "Ann"}, {"token", ann}});
  for(int seat : {2, 1}) h.send(2, {{"type", "kick"}, {"seat", seat}});
  CHECK_EQ(h.l.table_of(1), -1);
  CHECK_EQ(h.last(2, "state")["removed"].size(), 2);
  auto back = [&](int c, const std::string& name, const std::string& token, const std::string& with){
    h.send(c, {{"type", "join"}, {"table", id}, {"name", name}, {"token", token}, {"key", with}});
    return h.l.table_of(c) == id;
  };
  CHECK(!back(1, "Ann", ann, "a guess"));
  CHECK(!back(1, "Ann", ann, ""));
  CHECK(back(1, "Ann", ann, key));
  CHECK(!back(3, "Bob", bob, ""));                 // it lets in nobody else
  CHECK(h.last(2, "state")["removed"] == json::array({"Bob"}));
}

// The main table is nobody's own. With its host gone there would be no one left
// to let the others back.
TEST(the_main_table_keeps_nobody_out_once_its_people_have_gone){
  hall h;
  h.connect(1, "1.1.1.1");
  h.connect(2, "2.2.2.2");
  h.join(1, "Mal");
  h.join(2, "Bob");
  std::string token = h.last(2, "welcome").value("token", "");
  h.send(1, {{"type", "kick"}, {"seat", 1}});
  h.send(2, {{"type", "join"}, {"name", "Bob"}, {"token", token}});
  CHECK(h.error_code(2) == "removed");
  h.l.on_disconnect(1);
  h.send(2, {{"type", "join"}, {"name", "Bob"}, {"token", token}});
  CHECK_EQ(h.l.table_of(2), -1);                   // Mal may be back in a moment
  h.wait(600);                                     // but has given up the seat now
  h.send(2, {{"type", "join"}, {"name", "Bob"}, {"token", token}});
  CHECK_EQ(h.l.table_of(2), lobby::MAIN);
  CHECK(!h.last(2, "state").contains("removed"));
}

// Two people playing in one browser, or one trying it out with two tabs.
TEST(sending_away_someone_in_the_same_browser_does_not_keep_out_the_host){
  hall h;
  h.connect(1, "1.1.1.1");
  h.connect(2, "1.1.1.1");
  int id = h.create(1);
  h.send(1, {{"type", "join"}, {"table", id}, {"name", "Ann"}, {"device", "d"}});
  h.send(2, {{"type", "join"}, {"table", id}, {"name", "Bob"}, {"device", "d"}});
  h.send(1, {{"type", "kick"}, {"seat", 1}});
  h.send(1, {{"type", "leave"}});
  h.send(1, {{"type", "join"}, {"table", id}, {"name", "Anna"}, {"device", "d"}});
  CHECK_EQ(h.l.table_of(1), id);
}

// Two seats, one person: they got up and came back with another name.
TEST(a_seat_someone_left_themselves_does_not_hide_that_they_are_the_same){
  hall h;
  h.connect(1);
  h.connect(2);
  h.connect(3);
  h.join(1, "Ann");
  h.join(3, "Cho");
  auto sit = [&](const std::string& name){
    h.send(2, {{"type", "join"}, {"name", name}, {"device", "b"}});
    return h.l.table_of(2) == lobby::MAIN;
  };
  CHECK(sit("Bob"));
  h.send(1, {{"type", "start"}});
  h.send(2, {{"type", "leave"}});                  // the hand goes on: Bob's seat is still there
  CHECK_EQ(h.l.find(lobby::MAIN)->seat_count(), 3);
  CHECK(sit("Rob"));
  h.send(1, {{"type", "kick"}, {"seat", 3}});
  CHECK(!sit("Rab"));
  CHECK(h.error_code(2) == "removed");
}

// The people in the lobby need not load the page again to see that a table has
// been empty for long enough to make room for another.
TEST(the_lobby_hears_when_there_is_room_again){
  lobby_limits limits;
  limits.max_tables = 2;
  hall h(limits);
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  h.connect(3);
  int id = h.create(1);
  h.play_a_hand(id);
  h.send(1, {{"type", "leave"}});
  h.send(2, {{"type", "leave"}});
  h.wait(599);
  CHECK(!h.last(3, "lobby").value("can_create", true));
  size_t heard = h.out.got[3].size();
  h.wait(1);
  CHECK(h.last(3, "lobby").value("can_create", false));
  CHECK_EQ(h.out.got[3].size(), heard + 1);
  h.wait(60);
  CHECK_EQ(h.out.got[3].size(), heard + 1);        // said once
}

// A page keeps trying to get back to its table. After the server has started
// again, somebody else's table may have the same number.
TEST(a_join_meant_for_one_table_does_not_end_at_another_with_its_number){
  hall h;
  h.connect(1);
  int id = h.create(1);
  int64_t opened = h.last(1, "table_created").value("opened", (int64_t)0);
  h.send(1, {{"type", "join"}, {"table", id}, {"opened", opened - 60}, {"name", "Ann"}});
  CHECK(h.error_code(1) == "no_table");
  CHECK_EQ(h.l.table_of(1), -1);
  h.send(1, {{"type", "join"}, {"table", id}, {"opened", "long ago"}, {"name", "Ann"}});
  CHECK_EQ(h.l.table_of(1), -1);
  h.send(1, {{"type", "join"}, {"table", id}, {"opened", opened}, {"name", "Ann"}});
  CHECK_EQ(h.l.table_of(1), id);
  // The main table is always the main table.
  h.connect(2);
  h.send(2, {{"type", "join"}, {"table", lobby::MAIN}, {"opened", opened - 60}, {"name", "Bob"}});
  CHECK_EQ(h.l.table_of(2), lobby::MAIN);
}

TEST(everyone_who_connects_hears_which_version_of_the_page_there_is){
  hall h;
  h.connect(1);
  CHECK(!h.last(1, "hello").contains("page"));
  h.l.set_page_version("3f9c0a");
  h.connect(2);
  CHECK(h.last(2, "hello").value("page", "") == "3f9c0a");
  CHECK(h.out.got[2][0]["type"] == "hello");       // before anything else
}

TEST(a_table_where_nobody_played_closes_after_ten_minutes){
  hall h;
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  int id = h.create(1);
  h.join(1, "Ann", id);
  h.join(2, "Bob", lobby::MAIN);
  h.wait(20 * 60);
  CHECK_EQ(h.l.table_count(), 2);                // Ann is there
  h.send(1, {{"type", "leave"}});
  h.send(2, {{"type", "leave"}});
  h.wait(599);
  CHECK_EQ(h.l.table_count(), 2);
  h.wait(1);
  CHECK_EQ(h.l.table_count(), 1);
  CHECK(h.l.find(lobby::MAIN) != nullptr);
  CHECK_EQ(h.tables(1).size(), 1);               // the lobby heard
  h.join(1, "Ann", id);
  CHECK(h.error_code(1) == "no_table");
}

// A break: every phone locks itself, and with it goes every connection.
TEST(a_table_where_a_hand_was_played_outlasts_a_long_break){
  hall h;
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  int id = h.create(1);
  h.play_a_hand(id);
  std::string ann = h.last(1, "welcome").value("token", ""), bob = h.last(2, "welcome").value("token", "");
  int more = h.l.find(id)->seat(1).stack, less = h.l.find(id)->seat(0).stack;
  CHECK_EQ(more - less, 2);
  h.l.on_disconnect(1);
  h.l.on_disconnect(2);
  h.wait(3600);
  h.wait(3599);
  CHECK(h.l.find(id) != nullptr);
  CHECK_EQ(h.l.find(id)->seat_count(), 0);       // the seats were given up long ago ...

  h.connect(3);
  h.send(3, {{"type", "join"}, {"name", "Bob"}, {"table", id}, {"token", bob}});
  CHECK_EQ(h.l.table_of(3), id);                 // ... but not the chips
  CHECK_EQ(h.l.find(id)->seat(0).stack, more);
  h.l.on_disconnect(3);
  h.wait(7199);
  CHECK(h.l.find(id) != nullptr);                // the two hours start again whenever someone was there
  h.wait(1);
  CHECK(h.l.find(id) == nullptr);
  CHECK_EQ(h.l.table_count(), 1);
  h.connect(4);
  h.send(4, {{"type", "join"}, {"name", "Ann"}, {"table", id}, {"token", ann}});
  CHECK(h.error_code(4) == "no_table");
}

// Tables that are kept for people on a break must not keep others from playing.
TEST(a_table_standing_empty_makes_room_for_a_new_one){
  lobby_limits limits;
  limits.max_tables = 3;                         // the main one, and two more
  hall h(limits);
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  h.connect(3, "2.2.2.2");
  int first = h.create(1);
  h.play_a_hand(first);
  h.send(1, {{"type", "leave"}});
  h.send(2, {{"type", "leave"}});
  h.wait(60);
  int second = h.create(1);
  h.play_a_hand(second);
  h.send(1, {{"type", "leave"}});
  h.send(2, {{"type", "leave"}});
  h.wait(539);
  CHECK(!h.last(3, "lobby").value("can_create", true));
  CHECK_EQ(h.create(3), -1);
  CHECK(h.error_code(3) == "lobby_full");        // both were left less than ten minutes ago
  h.wait(1);
  h.send(3, {{"type", "list_tables"}});
  CHECK(h.last(3, "lobby").value("can_create", false));
  int third = h.create(3);
  CHECK(third > 0);
  CHECK(h.l.find(first) == nullptr);             // the one that was left first has gone
  CHECK(h.l.find(second) != nullptr);
  h.join(3, "Cho", third);
  h.wait(60);
  h.connect(4);
  CHECK(h.create(4) > 0);
  CHECK(h.l.find(second) == nullptr);
  CHECK(h.l.find(third) != nullptr);             // never one that somebody is at
}

// ... not even one where somebody sat down again a moment ago.
TEST(a_table_somebody_just_came_back_to_makes_no_room){
  lobby_limits limits;
  limits.max_tables = 2;
  hall h(limits);
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  h.connect(3);
  int id = h.create(1);
  h.play_a_hand(id);
  h.send(1, {{"type", "leave"}});
  h.send(2, {{"type", "leave"}});
  h.wait(3600);
  h.send(1, {{"type", "join"}, {"name", "Ann"}, {"table", id}, {"token", h.last(1, "welcome").value("token", "")}});
  CHECK_EQ(h.l.table_of(1), id);
  CHECK_EQ(h.create(3), -1);
  CHECK(h.error_code(3) == "lobby_full");
  CHECK_EQ(h.l.table_of(1), id);
}

// The same for the tables one visitor may have open.
TEST(an_empty_table_of_their_own_makes_room_for_a_visitors_next_one){
  lobby_limits limits;
  limits.tables_per_visitor = 1;
  hall h(limits);
  h.now = 1000;
  h.connect(1, "1.1.1.1");
  h.connect(2, "1.1.1.1");
  h.connect(3, "3.3.3.3");
  int others = h.create(3), mine = h.create(1);
  h.play_a_hand(mine);
  h.send(1, {{"type", "leave"}});
  h.send(2, {{"type", "leave"}});
  h.wait(599);
  CHECK_EQ(h.create(1), -1);
  CHECK(h.error_code(1) == "too_many_tables");
  h.wait(0);
  h.join(3, "Cho", others);
  h.wait(1);
  int next = h.create(1);
  CHECK(next > 0);
  CHECK(h.l.find(mine) == nullptr);
  CHECK(h.l.find(others) != nullptr);
}

// The main table never closes, so nothing else would clear its seats.
TEST(the_main_table_frees_the_seats_of_people_long_gone){
  hall h;
  h.connect(1);
  h.connect(2);
  h.join(1, "Ann", lobby::MAIN);
  h.l.on_disconnect(1);
  h.now += 600 * 1000;
  h.l.tick();
  CHECK_EQ(h.l.find(lobby::MAIN)->seat_count(), 0);
  CHECK_EQ(h.tables(2)[0].value("seats", -1), 0);   // the lobby heard
}

// Last week's players, bots and chat are gone; a name is anyone's again.
TEST(the_main_table_starts_afresh_two_hours_after_the_last_player){
  hall h;
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  h.connect(9);
  h.play_a_hand(lobby::MAIN);
  h.send(1, {{"type", "add_bot"}, {"style", "rules"}});
  h.send(1, {{"type", "chat"}, {"text", "bye"}});
  h.l.on_disconnect(1);
  h.l.on_disconnect(2);
  h.wait(7199);
  h.connect(3);
  h.join(3, "Ann", lobby::MAIN);
  CHECK(h.error_code(3) == "name_left");           // still hers, with her chips
  h.wait(1);
  CHECK_EQ(h.l.find(lobby::MAIN)->seat_count(), 0);
  CHECK_EQ(h.tables(9)[0].value("seats", -1), 0);  // the lobby heard
  h.join(3, "Ann", lobby::MAIN);
  CHECK_EQ(h.l.table_of(3), lobby::MAIN);
  CHECK(h.last(3, "chat_history")["messages"].empty());
  h.send(3, {{"type", "end_game"}});
  CHECK_EQ(h.last(3, "state")["standings"].size(), 1);
  // Nobody has played since, so there is less to wait for this time.
  h.l.on_disconnect(3);
  h.wait(600);
  CHECK(h.l.find(lobby::MAIN)->untouched());
}

// What "stop-when-empty" on the console waits for.
TEST(the_server_may_stop_once_nobody_has_a_seat_or_chips){
  hall h;
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  h.l.tick();
  CHECK(h.l.unused());                             // someone is looking at the list
  h.join(1, "Ann", lobby::MAIN);
  h.l.tick();
  CHECK(!h.l.unused());
  h.play_a_hand(lobby::MAIN);
  h.l.on_disconnect(1);
  h.l.on_disconnect(2);
  h.wait(600);
  CHECK_EQ(h.l.find(lobby::MAIN)->seat_count(), 0);
  CHECK(!h.l.unused());                            // the seats are free, the chips are kept
  h.wait(6600);
  CHECK(h.l.unused());                             // the table has started afresh

  h.connect(3);
  int id = h.create(3);
  CHECK(!h.l.unused());                            // Cho is about to sit down
  h.join(3, "Cho", id);
  h.send(3, {{"type", "leave"}});
  h.l.tick();
  CHECK(!h.l.unused());
  h.wait(600);
  CHECK(h.l.unused());                             // the table has closed
}

TEST(the_main_table_is_kept_while_anything_is_connected_to_it){
  hall h;
  h.now = 1000;
  h.connect(1);
  h.connect(2);
  h.send(1, {{"type", "join"}, {"name", "Robo"}, {"bot", true}});
  h.join(2, "Ann");
  h.send(2, {{"type", "leave"}});
  h.wait(3 * 7200);
  CHECK_EQ(h.l.find(lobby::MAIN)->seat_count(), 1);   // a bot from elsewhere may be playing
  h.l.on_disconnect(1);
  h.wait(500);
  h.connect(3);
  h.join(3, "Bob");
  h.wait(3 * 7200);
  CHECK_EQ(h.l.table_of(3), lobby::MAIN);
}

TEST(a_connection_that_took_a_seat_over_sends_the_old_one_to_the_lobby){
  hall h;
  h.connect(1);
  h.join(1, "Ann");
  std::string token = h.last(1, "welcome").value("token", "");
  h.connect(2);
  h.send(2, {{"type", "join"}, {"name", "Ann"}, {"token", token}});
  CHECK_EQ(h.l.table_of(2), lobby::MAIN);
  CHECK_EQ(h.l.table_of(1), -1);
  h.l.on_disconnect(1);
  CHECK(h.l.find(lobby::MAIN)->seat(0).connected);
}

TEST(the_console_kicks_by_name_and_table){
  hall h;
  h.connect(1);
  h.connect(2);
  int id = h.create(1);
  h.join(1, "Ann", id);
  h.join(2, "Ann", lobby::MAIN);
  std::string error;
  CHECK(!h.l.kick("Ann", 0, error));
  CHECK(error.find("more than one table") != std::string::npos);
  CHECK(h.l.kick("Ann", id, error));
  CHECK_EQ(h.l.table_of(1), -1);
  CHECK_EQ(h.l.table_of(2), lobby::MAIN);
  CHECK(!h.l.kick("Nobody", 0, error));
  CHECK(h.l.list().find("Friday") != std::string::npos);
  CHECK(h.l.roster().find("Main table") != std::string::npos);
}

TEST(the_host_closes_their_table_and_everyone_goes_back_to_the_lobby){
  hall h;
  for(int c : {1, 2, 3}) h.connect(c);
  int id = h.create(1);
  h.join(1, "Ann", id);
  h.join(2, "Bob", id);
  h.join(3, "Cid", lobby::MAIN);
  h.send(1, {{"type", "add_bot"}, {"count", 2}});
  h.send(1, {{"type", "start"}});               // a hand is being played: it is dropped
  CHECK(h.l.find(id)->get_stage() != WAITING);

  h.send(2, {{"type", "close_table"}});
  CHECK(h.error_code(2) == "not_host");
  CHECK(h.last(2, "error").value("message", "").find("Ann") != std::string::npos);
  h.send(3, {{"type", "close_table"}});
  CHECK(h.error_code(3) == "main_table");

  int lists = h.count(2, "lobby");
  h.send(1, {{"type", "close_table"}});
  CHECK(h.l.find(id) == nullptr);
  for(int c : {1, 2}){
    json left = h.last(c, "left");
    CHECK(left.value("reason", "") == "closed");
    CHECK(left.value("by", "") == "Ann");
    CHECK_EQ(h.l.table_of(c), -1);
    CHECK_EQ(h.tables(c).size(), 1);           // back in the lobby, without that table
  }
  CHECK_EQ(h.count(2, "lobby"), lists + 1);      // the list once, not twice
  CHECK_EQ(h.l.table_of(3), lobby::MAIN);        // the main table plays on
  // In the lobby, there is no table to close.
  h.send(1, {{"type", "close_table"}});
  CHECK(h.error_code(1) == "join_first");
}

TEST(whoever_opened_a_table_can_close_it_from_the_lobby){
  hall h;
  for(int c : {1, 2, 3}) h.connect(c);
  int id = h.create(1);
  json made = h.last(1, "table_created");
  std::string key = made.value("key", "");
  CHECK_EQ(key.size(), 32);
  h.join(1, "Ann", id);
  h.join(2, "Bob", id);
  h.send(2, {{"type", "add_bot"}});
  h.send(1, {{"type", "leave"}});
  CHECK_EQ(h.l.table_of(1), -1);
  CHECK(h.l.find(id)->host_name() == "Bob");     // no longer the host, but it is still her table
  h.send(2, {{"type", "add_bot"}});
  h.send(2, {{"type", "start"}});                // a hand is being played: it is dropped
  CHECK(h.l.find(id)->get_stage() != WAITING);

  int lists = h.count(1, "lobby");
  h.send(1, {{"type", "close_table"}, {"table", id}, {"key", key}});
  CHECK(h.l.find(id) == nullptr);
  CHECK(h.last(2, "left").value("reason", "") == "closed");
  CHECK(h.last(2, "left").value("by", "") == "Ann");
  CHECK_EQ(h.l.table_of(2), -1);
  CHECK_EQ(h.count(1, "lobby"), lists + 1);      // everyone sees that it is gone
  for(int c : {1, 2, 3}) CHECK_EQ(h.tables(c).size(), 1);
  CHECK_EQ(h.count(1, "error"), 0);

  // Once more: there is nothing left to close.
  h.send(1, {{"type", "close_table"}, {"table", id}, {"key", key}});
  CHECK(h.error_code(1) == "no_table");
}

TEST(a_table_is_closed_only_with_its_own_key){
  hall h;
  for(int c : {1, 2}) h.connect(c);
  int ann = h.create(1), bob = h.create(2);
  std::string anns = h.last(1, "table_created").value("key", ""), bobs = h.last(2, "table_created").value("key", "");
  CHECK(!anns.empty() && !bobs.empty() && anns != bobs);
  // Bob's, none, an empty one, something that is no key at all: from the lobby...
  for(const json& wrong : {json(bobs), json(), json(""), json(7), json::array({anns}), json{{"key", anns}}}){
    h.send(2, {{"type", "close_table"}, {"table", ann}, {"key", wrong}});
    CHECK(h.error_code(2) == "not_yours");
  }
  h.send(2, {{"type", "close_table"}, {"table", ann}});
  CHECK(h.error_code(2) == "not_yours");
  // ...or as the host of another table, which must not be closed by mistake.
  h.join(2, "Bob", bob);
  h.send(2, {{"type", "close_table"}, {"table", ann}});
  CHECK(h.error_code(2) == "not_yours");
  CHECK(h.l.find(ann) != nullptr && h.l.find(bob) != nullptr);
  CHECK_EQ(h.l.table_of(2), bob);

  // The main table has no key, and what is no table's number closes nothing.
  h.send(1, {{"type", "close_table"}, {"table", (int)lobby::MAIN}, {"key", ""}});
  CHECK(h.error_code(1) == "main_table");
  for(const json& nowhere : {json(99), json(-1), json("2"), json(2.0), json(), json::array({ann})}){
    h.send(1, {{"type", "close_table"}, {"table", nowhere}, {"key", anns}});
    CHECK(h.error_code(1) == "no_table");
  }
  CHECK_EQ(h.l.table_count(), 3);
  // With the right one it closes, though she sits at another table meanwhile.
  h.join(1, "Ann", bob);
  h.send(1, {{"type", "close_table"}, {"table", ann}, {"key", anns}});
  CHECK(h.l.find(ann) == nullptr);
  CHECK_EQ(h.l.table_of(1), bob);
}

TEST(a_tables_key_goes_only_to_whoever_opened_it){
  hall h;
  for(int c : {1, 2}) h.connect(c);
  int id = h.create(1);
  json made = h.last(1, "table_created");
  std::string key = made.value("key", "");
  h.join(1, "Ann", id);
  h.join(2, "Bob", id);
  h.send(1, {{"type", "chat"}, {"text", "hello"}});
  h.send(1, {{"type", "leave"}});
  h.connect(3);
  h.send(3, {{"type", "list_tables"}});
  for(int c : {1, 2, 3}){
    for(const json& m : h.out.got[c]){
      if(m["type"] != "table_created") CHECK(m.dump().find(key) == std::string::npos);
    }
  }
  // The list says when it was opened: that, with the number, is how she knows it again.
  int64_t now = (int64_t)std::time(nullptr);
  CHECK(made.value("opened", (int64_t)0) > now - 60 && made.value("opened", (int64_t)0) <= now);
  bool listed = false;
  for(const json& t : h.tables(3)){
    if(t["id"] == id) listed = t["opened"] == made["opened"];
    CHECK(t["opened"].is_number_integer());      // the main one too
  }
  CHECK(listed);
}

TEST(a_table_closed_before_its_opener_sat_down_names_nobody){
  hall h;
  for(int c : {1, 2, 3}) h.connect(c);
  int id = h.create(1);
  std::string key = h.last(1, "table_created").value("key", "");
  h.join(2, "Bob", id);
  h.l.on_disconnect(1);
  h.connect(1);                                  // somebody else, on the same number
  h.join(1, "Eve", id);
  h.send(3, {{"type", "close_table"}, {"table", id}, {"key", key}});   // Ann, on a new connection
  CHECK(h.last(2, "left").value("reason", "") == "closed");
  CHECK(!h.last(2, "left").contains("by"));      // least of all Eve
}

TEST(the_console_closes_any_table_but_the_main_one){
  hall h;
  h.connect(1);
  int id = h.create(1);
  h.join(1, "Ann", id);
  std::string error;
  CHECK(!h.l.close(lobby::MAIN, error));
  CHECK(error.find("main table") != std::string::npos);
  CHECK(!h.l.close(99, error));
  CHECK(error.find("no table 99") != std::string::npos);
  CHECK(h.l.close(id, error));
  CHECK(h.last(1, "left").value("reason", "") == "closed");
  CHECK(!h.last(1, "left").contains("by"));      // the server, not a person
  CHECK_EQ(h.l.table_count(), 1);
}

TEST(hands_are_saved_with_their_table){
  hall h;
  for(int c = 1; c <= 2; c++) h.connect(c);
  int id = h.create(1);
  h.join(1, "Ann", id);
  h.join(2, "Bob", id);
  h.send(1, {{"type", "start"}});
  table& t = *h.l.find(id);
  for(int guard = 0; guard < 50 && t.get_stage() != WAITING; guard++){
    int s = t.get_turn();
    h.send(s == 0 ? 1 : 2, {{"type", "action"}, {"action", "fold"}});
  }
  CHECK(t.get_stage() == WAITING);
  CHECK_EQ(t.last_hand()["table"].value("id", 0), id);
  CHECK(t.last_hand()["table"].value("name", "") == "Friday");
}
