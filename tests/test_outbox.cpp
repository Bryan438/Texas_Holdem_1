// One client must not be able to hold up the others: neither by not reading
// what it is sent, nor by sending without end.
#include <atomic>
#include <chrono>
#include <string>
#include <thread>
#include <vector>
#include <unistd.h>
#include <sys/socket.h>
#include "test_framework.h"
#include "message_pace.h"
#include "outbox.h"
#include "transport.h"

namespace {

struct counting_listener: public observer{
  std::atomic<int> messages{0}, disconnects{0};
  void on_message(int, const std::string&) override{ messages++; }
  void on_disconnect(int) override{ disconnects++; }
};

double seconds_since(std::chrono::steady_clock::time_point start){
  return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
}

}

TEST(outbox_sends_in_order_and_says_goodbye){
  std::vector<std::string> sent;
  int cuts = 0;
  outbox box([&](const std::string& data){ sent.push_back(data); return true; }, [&]{ cuts++; });
  for(int i = 0; i < 100; i++) box.put(std::to_string(i));
  box.finish();                                  // what was waiting still goes out
  CHECK_EQ(sent.size(), 100);
  if(sent.size() == 100) CHECK(sent[0] == "0" && sent[99] == "99");
  box.put("too late");
  CHECK_EQ(sent.size(), 100);
  CHECK_EQ(cuts, 0);
}

TEST(outbox_cuts_off_a_client_that_cannot_be_reached){
  std::atomic<int> tries{0}, cuts{0};
  outbox box([&](const std::string&){ tries++; return false; }, [&]{ cuts++; });
  box.put("a");
  box.put("b");
  box.finish();
  CHECK_EQ(tries.load(), 1);                     // once is enough to know
  CHECK_EQ(cuts.load(), 1);
}

TEST(a_client_that_does_not_read_holds_nobody_up){
  int sv[2];
  CHECK_EQ(socketpair(AF_UNIX, SOCK_STREAM, 0, sv), 0);
  transport* tp = transport::get_instance();
  counting_listener c;
  tp->set_listener(&c);
  tp->open_link(sv[0], false);
  std::thread reader(&transport::read, tp, sv[0]);

  // A megabyte for a client that reads none of it.
  auto start = std::chrono::steady_clock::now();
  std::string message(1024, 'x');
  for(int i = 0; i < 1024; i++) tp->send_line(sv[0], message);
  CHECK(seconds_since(start) < 1);
  reader.join();                                 // cut off: the game heard, the seat waits
  CHECK_EQ(c.disconnects.load(), 1);
  CHECK(seconds_since(start) < 5);
  tp->set_listener(NULL);
  close(sv[1]);
}

TEST(a_flood_of_messages_is_cut_off){
  int sv[2];
  CHECK_EQ(socketpair(AF_UNIX, SOCK_STREAM, 0, sv), 0);
  transport* tp = transport::get_instance();
  counting_listener c;
  tp->set_listener(&c);
  std::thread reader(&transport::read, tp, sv[0]);
  std::string line = "{\"type\":\"list_tables\"}\n", all;
  for(int i = 0; i < 20000; i++) all += line;
  std::thread flood([&]{
    for(size_t at = 0; at < all.size(); ){
      ssize_t n = write(sv[1], all.data() + at, all.size() - at);
      if(n <= 0) break;                          // hung up on
      at += n;
    }
  });
  reader.join();
  flood.join();
  CHECK_EQ(c.disconnects.load(), 1);
  CHECK(c.messages.load() <= 2 * message_pace::AT_ONCE);
  tp->set_listener(NULL);
  close(sv[1]);
}

TEST(message_pace_lets_players_through){
  message_pace p;
  CHECK_EQ(p.wait_ms(3, 1000), 0);               // a page that comes back
  int64_t now = 1000;
  for(int i = 0; i < 500; i++){                  // someone who clicks ten times a second
    now += 100;
    CHECK_EQ(p.wait_ms(1, now), 0);
  }
  CHECK_EQ(p.wait_ms(message_pace::AT_ONCE, now + 10000), 0);
  // One more than allowed waits its turn; after the wait all is well again.
  int64_t wait = p.wait_ms(1, now + 10000);
  CHECK_EQ(wait, 1000 / message_pace::PER_SECOND);
  CHECK_EQ(p.wait_ms(1, now + 10000 + 2 * wait), 0);
  // A flood does not.
  CHECK(p.wait_ms(1000, now + 20000) > message_pace::TOO_LONG_MS);
}
