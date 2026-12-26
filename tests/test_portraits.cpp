// The portrait a person chose on the web page: the table passes its number on
// to everybody, in the seats and with what they say, and keeps it for them.
#include <string>
#include "test_framework.h"
#include "table_harness.h"
#include "lobby.h"

namespace {

struct faces: harness{
  explicit faces(int players = 0) : harness(players){}
  void sit(int c, const std::string& name, const json& face, const std::string& token = ""){
    t.on_connect(c);
    json msg = {{"type", "join"}, {"name", name}, {"face", face}};
    if(!token.empty()) msg["token"] = token;
    send(c, msg);
  }
  // What `viewer` sees at the seat of `name`: 0 = no portrait chosen, -1 = nobody there.
  int face_of(const std::string& name, int viewer){
    json state = last(viewer, "state");
    for(const json& s : state["seats"]){
      if(s["name"] == name) return s.value("face", 0);
    }
    return -1;
  }
};

}

TEST(a_chosen_portrait_is_seen_by_everyone){
  faces h;
  h.sit(1, "Ann", 7);
  h.sit(2, "Bob", 0);        // said to have none
  h.join(3, "Cid");          // a client that knows nothing of portraits
  for(int viewer : {1, 2, 3}){
    CHECK_EQ(h.face_of("Ann", viewer), 7);
    CHECK_EQ(h.face_of("Bob", viewer), 0);
    CHECK_EQ(h.face_of("Cid", viewer), 0);
  }
  // Not a word about it for those who have none.
  CHECK(!h.last(1, "state")["seats"][1].contains("face"));

  h.send(1, {{"type", "chat"}, {"text", "hello"}});
  CHECK_EQ(h.last(2, "chat").value("face", 0), 7);
  h.send(3, {{"type", "chat"}, {"phrase", "gg"}});
  CHECK(!h.last(2, "chat").contains("face"));
  // Someone who sits down later sees who wrote what, even once they are gone.
  h.send(1, {{"type", "leave"}});
  h.join(4, "Dora");
  json said = h.last(4, "chat_history")["messages"];
  CHECK_EQ(said.size(), 2);
  CHECK_EQ(said[0].value("face", 0), 7);
  CHECK(!said[1].contains("face"));
}

TEST(a_portrait_is_kept_until_another_is_chosen){
  faces h;
  h.sit(1, "Ann", 7);
  h.join(2, "Bob");
  std::string token = h.token_of(1);

  h.t.on_disconnect(1);
  CHECK_EQ(h.face_of("Ann", 2), 7);
  h.join(11, "Ann", token);              // back without a word about it: as before
  CHECK_EQ(h.face_of("Ann", 2), 7);
  h.sit(12, "Ann", 9, token);            // from another device, with another one
  CHECK_EQ(h.face_of("Ann", 2), 9);

  h.send(12, {{"type", "leave"}});
  CHECK_EQ(h.face_of("Ann", 2), -1);
  h.join(13, "Ann", token);              // up from the table and back
  CHECK_EQ(h.face_of("Ann", 2), 9);
  h.send(13, {{"type", "leave"}});
  h.sit(14, "Ann", 0, token);            // back to the one that goes with the name
  CHECK_EQ(h.face_of("Ann", 2), 0);
}

TEST(a_portrait_that_makes_no_sense_counts_as_none){
  int c = 1;
  for(const json& wrong : {json(-1), json(100), json(3.5), json("7"), json(true), json(nullptr), json::array({7}),
                           json{{"a", 1}}, json(18446744073709551615ULL), json(1e300)}){
    faces h;
    h.sit(c, "Ann", wrong);
    CHECK_EQ(h.face_of("Ann", c), 0);    // seated all the same
  }
  faces h;
  h.sit(1, "Ann", 1);
  h.sit(2, "Bob", 99);
  CHECK_EQ(h.face_of("Ann", 1), 1);
  CHECK_EQ(h.face_of("Bob", 1), 99);
}

TEST(a_portrait_gets_through_the_lobby){
  fake_sender out;
  int64_t now = 0;
  lobby l(&out, quiet_config(), lobby_limits(), [&now]{ return now; });
  l.on_connect(1);
  l.on_message(1, json{{"type", "join"}, {"name", "Ann"}, {"table", (int)lobby::MAIN}, {"face", 12}}.dump());
  json seats;
  for(const json& m : out.got[1]){
    if(m["type"] == "state") seats = m["seats"];
  }
  CHECK_EQ(seats.size(), 1);
  CHECK_EQ(seats[0].value("face", 0), 12);
}
