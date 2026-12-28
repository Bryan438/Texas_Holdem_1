#ifndef _LOBBY_H_
#define _LOBBY_H_

#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include "table.h"

struct lobby_limits{
  int max_tables = 20;          // tables open at once, the main table included
  int tables_per_visitor = 5;   // ...and at most this many opened by one visitor (0 = no limit)
  int password_tries = 5;       // wrong passwords one visitor may try in a minute (0 = no limit)
  int idle_close_seconds = 600; // a table nobody is at closes after this long, or, once a hand has
  int keep_seconds = 7200;      // been played there, after this long (0 = never): a break with every
                                // phone locked must not cost anyone their chips. The main table
                                // never closes: it starts afresh instead.
};

// Several tables behind one server. A connection starts in the lobby: it sees
// the list of tables, may open a new one, and sits down at one table at a
// time. Everything it sends while seated goes to that table, which runs the
// game exactly as on its own; getting up (leave, kick) brings it back here.
//
// Lobby messages (client -> server):
//   {"type":"list_tables"}
//   {"type":"create_table","name":"Friday","blinds":[2,5],"chips":500,"password":"..."}
//       blinds one of 1/2, 2/5, 5/10; chips 20 to 500 big blinds (default 100);
//       password optional (a private table).
//       Answer: {"type":"table_created","table":3,"opened":1798261320,"key":"..."}
//       "key" is a secret: whoever has it may close the table from the lobby.
//       Numbers count from 1 again when the server starts again, so "opened" (when
//       it was, in seconds since 1970) is needed to know the table in a later list
//   {"type":"join","table":3,"name":"Ann","password":"...","token":"..."}
//       without "table": the main table, so older clients and thbot still work;
//       a seat's own name and token need no password. With "opened" as well (from the
//       list) it is meant for that very table: refused ("no_table") if another one has
//       its number by now. The main table is always the same one. With the "key" from
//       "table_created", whoever opened the table is never kept out of it, not even by
//       a host who removed them.
//   {"type":"close_table"}   the host closes the table they sit at (not the main
//       one): everyone there gets {"type":"left","reason":"closed","by":"Ann"}
//       ("by" is left out when the server closed it)
//       and is back in the lobby; a hand being played is dropped
//   {"type":"close_table","table":3,"key":"..."}   the same, by whoever opened the
//       table and from anywhere, whether or not they sit there or are its host
// Server -> client: {"type":"lobby","tables":[...],"max_tables":20,"can_create":true},
// sent on connecting, on getting up from a table, and whenever the list changes.
// The first message of all is {"type":"hello","lobby":true,"page":"3f9c0a7be1d2"}: "page" says
// which version of the web page this server hands out. A page that was told another
// one before is out of date, and loads itself again.
class lobby: public observer{
  public:
    using clock_fn = table::clock_fn;

    lobby(sender* out, table_config base, lobby_limits limits = lobby_limits(), clock_fn clock = nullptr);

    void on_connect(int client) override;
    void on_message(int client, const std::string& line) override;
    void on_disconnect(int client) override;
    void tick();

    // Who is behind a connection, for the limits per visitor: the address it
    // comes from ("" = not known, then the connection stands for itself).
    void set_address_of(std::function<std::string(int)> fn){ address_of = fn; }
    // Said to everyone who connects ("" = nothing is said about it).
    void set_page_version(const std::string& version){ page_version = version; }

    // The server's console.
    std::string list() const;
    std::string roster() const;
    bool kick(const std::string& name, int table_id, std::string& error);
    bool close(int table_id, std::string& error);

    // Nobody has a seat or chips anywhere, so ending the server takes nothing
    // from anyone: it has just started, or every table that was opened has
    // closed and the main one has started afresh.
    bool unused() const;

    // Tests.
    int table_count() const { return (int)tables.size(); }
    table* find(int id);
    int table_of(int client) const;   // -1 = in the lobby
    static constexpr int MAIN = 1;

  private:
    struct entry{
      int id = 0;
      std::string password;           // "" = anyone may sit down
      std::string opened_by;          // the visitor who did ("" = the server)
      int64_t opened_at = 0;          // when (seconds since 1970)
      std::string key;                // closes it, whoever sends it ("" = nobody may)
      int opener = -1;                // the connection that opened it, as long as it lasts,
      std::string opener_name;        // and the name it first sat down there with
      bool permanent = false;
      int64_t empty_since = 0;        // nobody here since (lobby clock), 0 = someone is
      bool played = false;            // a hand has been dealt here
      std::unique_ptr<table> game;
      json shown;                     // what the lobby list last said about it
    };

    sender* out;
    table_config base;
    lobby_limits limits;
    clock_fn now_ms;
    std::map<int, entry> tables;      // by id: oldest first
    int next_id = MAIN;
    std::set<int> clients;            // every connection
    std::map<int, int> seated_at;     // connection -> table id
    std::function<std::string(int)> address_of;
    std::string page_version;
    bool could_create = true;         // what the list last said about opening another table
    std::map<std::string, std::deque<int64_t>> wrong_passwords;   // visitor -> when they last tried one
    static constexpr int PASSWORD_WINDOW_MS = 60000;

    int open_table(const std::string& name, int small_blind, int big_blind, int chips,
                   const std::string& password, bool permanent);
    // by: the person who closed it ("" = the server); why: for the server's log.
    void close_table(int id, const std::string& by = "", const std::string& why = "nobody was at it");
    void renew(entry& e);
    const entry* longest_empty(const std::string& opened_by = "") const;
    void handle_close(int client, int id);
    void handle_close_by_key(int client, const json& msg);
    void handle_create(int client, const json& msg);
    void handle_join(int client, const json& msg);
    std::string visitor(int client) const;
    bool guessed_too_often(const std::string& who) const;
    void sync(int id);
    json describe(const entry& e) const;
    json lobby_message() const;
    bool can_create() const { return (int)tables.size() < limits.max_tables || longest_empty() != nullptr; }
    void broadcast_lobby();
    void send(int client, const json& msg);
    void send_error(int client, const std::string& message, const std::string& code);
};

#endif
