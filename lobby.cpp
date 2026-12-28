#include <algorithm>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <vector>
#include "lobby.h"
#include "text.h"
#include "token.h"

static int64_t steady_ms(){
  using namespace std::chrono;
  return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

// Stands for a visitor whose address is not known.
static std::string connection_name(int client){
  return "#" + std::to_string(client);
}

// The blinds a new table may have.
static const int BLIND_CHOICES[][2] = {{1, 2}, {2, 5}, {5, 10}};

lobby::lobby(sender* o, table_config b, lobby_limits l, clock_fn clock)
  : out(o), base(b), limits(l), now_ms(clock ? clock : steady_ms){
  std::string name = base.table_name.empty() ? "Main table" : base.table_name;
  open_table(name, base.small_blind, base.big_blind, base.starting_stack, "", true);
}

int lobby::open_table(const std::string& name, int small_blind, int big_blind, int chips,
                      const std::string& password, bool permanent){
  int id = next_id++;
  table_config c = base;
  c.table_id = id;
  c.table_name = name;
  c.small_blind = small_blind;
  c.big_blind = big_blind;
  c.starting_stack = chips;
  if(c.seed != 0){
    c.seed += id - 1;   // tests: every table its own, still repeatable, decks
  }
  entry& e = tables[id];
  e.id = id;
  e.password = password;
  e.permanent = permanent;
  e.opened_at = (int64_t)std::time(nullptr);
  e.game.reset(new table(out, c, now_ms));
  e.shown = describe(e);
  return id;
}

table* lobby::find(int id){
  auto it = tables.find(id);
  return it == tables.end() ? nullptr : it->second.game.get();
}

int lobby::table_of(int client) const{
  auto it = seated_at.find(client);
  return it == seated_at.end() ? -1 : it->second;
}

// ---------------------------------------------------------------- connections

void lobby::on_connect(int client){
  clients.insert(client);
  json hello = {{"type", "hello"}, {"lobby", true},
                {"message", "Send {\"type\":\"join\",\"name\":\"<your name>\"} to sit down at the main "
                            "table, or pick a table from the list"}};
  if(!page_version.empty()){
    hello["page"] = page_version;
  }
  send(client, hello);
  send(client, lobby_message());
}

void lobby::on_message(int client, const std::string& line){
  json msg = json::parse(line, nullptr, false);
  if(msg.is_discarded() || !msg.is_object() || !msg.contains("type") || !msg["type"].is_string()){
    send_error(client, "bad message: expected a JSON object with a \"type\" field", "bad_message");
    return;
  }
  std::string type = msg["type"].get<std::string>();
  if(type == "list_tables"){
    send(client, lobby_message());
    return;
  }
  // A table named is the one that is meant, wherever they sit themselves.
  if(type == "close_table" && msg.contains("table")){
    handle_close_by_key(client, msg);
    return;
  }

  int at = table_of(client);
  if(at >= 0){
    if(type == "create_table"){
      send_error(client, "leave your table first", "at_table");
      return;
    }
    if(type == "close_table"){
      handle_close(client, at);
      return;
    }
    // Everything else is the table's business, a second join included (it says so).
    tables[at].game->on_message(client, line);
    sync(at);
    return;
  }

  if(type == "create_table"){
    handle_create(client, msg);
  }
  else if(type == "join"){
    handle_join(client, msg);
  }
  else{
    send_error(client, "sit down at a table first", "join_first");
  }
}

void lobby::on_disconnect(int client){
  clients.erase(client);
  // The next connection with this number is someone else.
  if(visitor(client) == connection_name(client)){
    for(auto& [id, e] : tables){
      if(e.opened_by == connection_name(client)) e.opened_by.clear();
    }
    wrong_passwords.erase(connection_name(client));
  }
  for(auto& [id, e] : tables){
    if(e.opener == client) e.opener = -1;
  }
  int at = table_of(client);
  if(at < 0){
    return;
  }
  seated_at.erase(client);
  // The table keeps the seat for them to come back to, as it always has.
  tables[at].game->on_disconnect(client);
  sync(at);
}

// ---------------------------------------------------------------- lobby requests

std::string lobby::visitor(int client) const{
  std::string address = address_of ? address_of(client) : "";
  return address.empty() ? connection_name(client) : address;
}

// A short password falls quickly to someone who may try as often as they like.
bool lobby::guessed_too_often(const std::string& who) const{
  auto it = wrong_passwords.find(who);
  return limits.password_tries > 0 && it != wrong_passwords.end() &&
         (int)it->second.size() >= limits.password_tries && now_ms() - it->second.front() < PASSWORD_WINDOW_MS;
}

// A table is kept for a good while after its people have gone, but not at the
// cost of someone who wants to play now: the one that has stood empty longest may
// go, if that is long enough for a table where nobody has played. Null: none.
const lobby::entry* lobby::longest_empty(const std::string& opened_by) const{
  const entry* found = nullptr;
  for(const auto& [id, e] : tables){
    if(!e.permanent && e.empty_since > 0 && now_ms() - e.empty_since >= limits.idle_close_seconds * 1000LL &&
       (opened_by.empty() || e.opened_by == opened_by) && (found == nullptr || e.empty_since < found->empty_since)){
      found = &e;
    }
  }
  return found;
}

void lobby::handle_create(int client, const json& msg){
  const std::string make_room = "it was empty, and somebody wants to open another";
  if((int)tables.size() >= limits.max_tables && !longest_empty()){
    send_error(client, "the lobby is full: at most " + std::to_string(limits.max_tables) + " tables",
               "lobby_full");
    return;
  }
  // One visitor must not take up the whole lobby.
  std::string who = visitor(client);
  int theirs = std::count_if(tables.begin(), tables.end(), [&](const auto& t){ return t.second.opened_by == who; });
  if(limits.tables_per_visitor > 0 && theirs >= limits.tables_per_visitor && !longest_empty(who)){
    send_error(client, "you have " + std::to_string(theirs) + " tables open: a table closes once nobody has "
                       "been at it for a while", "too_many_tables");
    return;
  }
  std::string name = msg.contains("name") && msg["name"].is_string() ? msg["name"].get<std::string>() : "";
  if(!clean_name(name)){
    send_error(client, "a table's name must be 1-24 printable characters", "table_name");
    return;
  }
  int small_blind = 1, big_blind = 2;
  if(msg.contains("blinds")){
    const json& b = msg["blinds"];
    bool known = false;
    if(b.is_array() && b.size() == 2 && b[0].is_number_integer() && b[1].is_number_integer()){
      for(const auto& choice : BLIND_CHOICES){
        if(b[0].get<int>() == choice[0] && b[1].get<int>() == choice[1]){
          small_blind = choice[0];
          big_blind = choice[1];
          known = true;
        }
      }
    }
    if(!known){
      send_error(client, "blinds must be 1/2, 2/5 or 5/10", "bad_blinds");
      return;
    }
  }
  int chips = 100 * big_blind;
  if(msg.contains("chips")){
    if(!msg["chips"].is_number_integer() || msg["chips"].get<int>() < 20 * big_blind ||
       msg["chips"].get<int>() > 500 * big_blind){
      send_error(client, "starting chips must be 20 to 500 big blinds (" + std::to_string(20 * big_blind) +
                         " to " + std::to_string(500 * big_blind) + ")", "bad_chips");
      return;
    }
    chips = msg["chips"].get<int>();
  }
  std::string password = msg.contains("password") && msg["password"].is_string()
                           ? msg["password"].get<std::string>() : "";
  if(characters(password) > 32){
    send_error(client, "a password can be at most 32 characters", "bad_password");
    return;
  }

  if(limits.tables_per_visitor > 0 && theirs >= limits.tables_per_visitor){
    close_table(longest_empty(who)->id, "", make_room);
  }
  if((int)tables.size() >= limits.max_tables){
    close_table(longest_empty()->id, "", make_room);
  }
  int id = open_table(name, small_blind, big_blind, chips, password, false);
  entry& e = tables[id];
  e.opened_by = who;
  e.opener = client;
  e.key = make_token();
  if(base.log_events) printf("[lobby] table %d \"%s\" opened (blinds %d/%d, %d chips%s)\n", id, name.c_str(),
         small_blind, big_blind, chips, password.empty() ? "" : ", private");
  send(client, {{"type", "table_created"}, {"table", id}, {"opened", e.opened_at}, {"key", e.key}});
  broadcast_lobby();
}

void lobby::handle_join(int client, const json& msg){
  int id = MAIN;
  if(msg.contains("table")){
    if(!msg["table"].is_number_integer()){
      send_error(client, "\"table\" must be a table's number", "no_table");
      return;
    }
    id = msg["table"].get<int>();
  }
  // The numbers start again whenever the server does: a page that was at table 2
  // must not find itself at somebody else's table 2.
  auto it = tables.find(id);
  if(it == tables.end() || (msg.contains("opened") && !it->second.permanent && msg["opened"] != it->second.opened_at)){
    send_error(client, "there is no table " + std::to_string(id) + " (it may have closed)", "no_table");
    send(client, lobby_message());
    return;
  }
  entry& e = it->second;
  // Only what the table asks for goes on to it. The message as it came may be
  // nested so deep that writing it out again would overflow the stack.
  json join = {{"type", "join"}};
  for(const char* field : {"name", "token", "bot", "face", "device"}){
    if(msg.contains(field) && msg[field].is_primitive()){
      join[field] = msg[field];
    }
  }
  // Where they come from is not for them to say.
  std::string address = address_of ? address_of(client) : "";
  if(!address.empty()){
    join["from"] = address;
  }
  // Someone else may have become the host while the one whose table it is was away.
  if(!e.key.empty() && msg.contains("key") && msg["key"] == e.key){
    e.game->let_back(join);
  }
  auto text = [&msg](const char* field){
    return msg.contains(field) && msg[field].is_string() ? msg[field].get<std::string>() : std::string();
  };
  // Whoever has a place there gave the password once. Someone guessing it from
  // the same address must not keep them from coming back to their cards. And
  // whoever was sent away need not look for the password first to be told so.
  if(!e.password.empty() && !e.game->holds_place(text("name"), text("token")) && !e.game->keeps_out(join)){
    std::string given = text("password");
    std::string who = visitor(client);
    if(!given.empty() && guessed_too_often(who)){
      // Not even the right one now: it would tell a guesser what it is.
      send_error(client, "too many wrong passwords: try again in a minute", "password_wait");
      return;
    }
    if(given != e.password){
      if(!given.empty()){
        std::deque<int64_t>& tries = wrong_passwords[who];   // the last few are all that counts
        tries.push_back(now_ms());
        if((int)tries.size() > limits.password_tries) tries.pop_front();
      }
      send_error(client, given.empty() ? "this table is private: it needs a password" : "wrong password",
                 "bad_password");
      return;
    }
  }
  seated_at[client] = id;
  e.game->on_message(client, join.dump());
  int seat = e.game->seat_of(client);
  if(seat >= 0){
    e.empty_since = 0;     // from now on, not from the next tick: somebody may open a table before it
  }
  if(client == e.opener && seat >= 0 && e.opener_name.empty()){
    e.opener_name = e.game->seat(seat).name;
  }
  sync(id);   // a join the table refused (name taken, full) leaves them in the lobby
}

// After the table had its say: whoever no longer has a seat there is back in
// the lobby, and the list is sent again if what it shows changed.
void lobby::sync(int id){
  auto it = tables.find(id);
  if(it == tables.end()){
    return;
  }
  entry& e = it->second;
  if(e.permanent && e.game->people_seated() == 0){
    e.game->let_everyone_back();     // the main table is everybody's: with its host gone, nobody could
  }
  std::vector<int> gone;
  for(const auto& [client, at] : seated_at){
    if(at == id && e.game->seat_of(client) < 0){
      gone.push_back(client);
    }
  }
  for(int client : gone){
    seated_at.erase(client);
  }
  json now = describe(e);
  if(now != e.shown){
    e.shown = now;
    broadcast_lobby();          // reaches those who just got up too
  }
  else{
    for(int client : gone){
      send(client, lobby_message());
    }
  }
}

// ---------------------------------------------------------------- the clock

void lobby::tick(){
  for(auto it = wrong_passwords.begin(); it != wrong_passwords.end(); ){
    bool over = it->second.empty() || now_ms() - it->second.back() >= PASSWORD_WINDOW_MS;
    it = over ? wrong_passwords.erase(it) : std::next(it);
  }
  std::vector<int> ids;
  for(const auto& [id, e] : tables){
    ids.push_back(id);
  }
  for(int id : ids){
    entry& e = tables[id];
    e.game->tick();
    sync(id);
    e.played = e.played || e.game->hand_number() > 0;
    // A table with nobody at it (people, that is) closes after a while. The
    // main table stays; it starts afresh instead, but not while bots that
    // connected from elsewhere play there on their own.
    bool in_use = e.game->people_here() > 0;
    if(e.permanent && !in_use){
      in_use = std::any_of(seated_at.begin(), seated_at.end(), [id](const auto& at){ return at.second == id; });
    }
    if(in_use){
      e.empty_since = 0;
      continue;
    }
    if(e.empty_since == 0){
      e.empty_since = now_ms();
    }
    int keep = e.played ? limits.keep_seconds : limits.idle_close_seconds;
    if(keep <= 0 || now_ms() - e.empty_since < keep * 1000LL){
      continue;
    }
    if(!e.permanent){
      close_table(id);
    }
    else if(!e.game->untouched()){
      renew(e);
    }
  }
  if(can_create() != could_create){
    broadcast_lobby();        // a table has been empty for long enough to make room for another
  }
}

// Last week's names, chips, bots and chat are of no use to whoever comes
// next: the same table, as if it had just been opened.
void lobby::renew(entry& e){
  table_config c = e.game->settings();
  if(base.log_events){
    printf("[lobby] table %d \"%s\" starts afresh: nobody has been at it\n", e.id, c.table_name.c_str());
  }
  e.game.reset(new table(out, c, now_ms));
  e.played = false;
  sync(e.id);
}

// The host is done with their table: everyone there goes back to the lobby.
void lobby::handle_close(int client, int id){
  entry& e = tables[id];
  table& t = *e.game;
  const player& p = t.seat(t.seat_of(client));
  if(p.bot){
    send_error(client, "bots cannot close a table", "bots_cannot");
  }
  else if(e.permanent){
    send_error(client, "the main table stays open", "main_table");
  }
  else if(t.host_name() != p.name){
    send_error(client, "only the host (" + t.host_name() + ") can close the table", "not_host");
  }
  else{
    close_table(id, p.name, "by its host, " + p.name);
  }
}

// Whoever opened a table may close it later too, when they have got up and
// somebody else is the host, or nobody. The key shows that it is them.
void lobby::handle_close_by_key(int client, const json& msg){
  auto it = msg["table"].is_number_integer() ? tables.find(msg["table"].get<int>()) : tables.end();
  if(it == tables.end()){
    send_error(client, "there is no such table (it may have closed)", "no_table");
    return;
  }
  const entry& e = it->second;
  if(e.permanent){
    send_error(client, "the main table stays open", "main_table");
  }
  else if(e.key.empty() || !msg.contains("key") || msg["key"] != e.key){
    send_error(client, "only whoever opened this table can close it from the lobby", "not_yours");
  }
  else{
    std::string by = e.opener_name;      // the entry is gone before this is said
    close_table(e.id, by, "by whoever opened it" + (by.empty() ? "" : ", " + by));
  }
}

void lobby::close_table(int id, const std::string& by, const std::string& why){
  entry& e = tables[id];
  if(base.log_events){
    printf("[lobby] table %d \"%s\" closed: %s\n", id, e.game->settings().table_name.c_str(), why.c_str());
  }
  // Bots that joined over the network may still be sitting there.
  std::vector<int> seated;
  for(const auto& [client, at] : seated_at){
    if(at == id) seated.push_back(client);
  }
  json left = {{"type", "left"}, {"reason", "closed"}};
  if(!by.empty()){
    left["by"] = by;
  }
  tables.erase(id);   // first, so the list each of them gets no longer has it
  for(int client : seated){
    seated_at.erase(client);
    send(client, left);
  }
  broadcast_lobby();  // to everyone in the lobby, those just sent back included
}

// The server's console: close a table, whoever is at it.
bool lobby::close(int table_id, std::string& error){
  auto it = tables.find(table_id);
  if(it == tables.end()){
    error = "there is no table " + std::to_string(table_id) + " (type tables to see them)";
    return false;
  }
  if(it->second.permanent){
    error = "the main table stays open";
    return false;
  }
  close_table(table_id, "", "from the console");
  return true;
}

// ---------------------------------------------------------------- the list

json lobby::describe(const entry& e) const{
  const table& t = *e.game;
  const table_config& c = t.settings();
  return {{"id", e.id}, {"name", c.table_name}, {"private", !e.password.empty()},
          {"main", e.permanent}, {"blinds", {c.small_blind, c.big_blind}}, {"chips", c.starting_stack},
          {"seats", t.seat_count()}, {"people", t.people_seated()}, {"bots", t.bots_seated()}, {"max", MAX_PLAYERS},
          {"playing", t.get_stage() != WAITING}, {"host", t.host_name()}, {"opened", e.opened_at}};
}

json lobby::lobby_message() const{
  json list = json::array();
  for(const auto& [id, e] : tables){
    list.push_back(e.shown);
  }
  return {{"type", "lobby"}, {"tables", list}, {"max_tables", limits.max_tables},
          {"can_create", can_create()}};
}

// Only to those in the lobby: people at a table have the table to look at.
void lobby::broadcast_lobby(){
  could_create = can_create();
  std::string line = lobby_message().dump(-1, ' ', false, json::error_handler_t::replace);   // once for all
  for(int client : clients){
    if(!seated_at.count(client)){
      out->send_line(client, line);
    }
  }
}

void lobby::send(int client, const json& msg){
  out->send_line(client, msg.dump(-1, ' ', false, json::error_handler_t::replace));
}

void lobby::send_error(int client, const std::string& message, const std::string& code){
  send(client, {{"type", "error"}, {"message", message}, {"code", code}});
}

// ---------------------------------------------------------------- console

std::string lobby::list() const{
  std::string text;
  for(const auto& [id, e] : tables){
    const table& t = *e.game;
    const table_config& c = t.settings();
    char line[120];
    snprintf(line, sizeof(line), " %d/%-3d %5d chips  %2d people, %2d seats  %-8s host ",
             c.small_blind, c.big_blind, c.starting_stack,
             t.people_seated(), t.seat_count(), t.get_stage() != WAITING ? "playing" : "waiting");
    text += (id < 10 ? "   " : "  ") + std::to_string(id) + "  " + padded(c.table_name, 24) + line +
            (t.host_name().empty() ? "-" : t.host_name()) + (e.password.empty() ? "" : "  [private]") + "\n";
  }
  return text;
}

std::string lobby::roster() const{
  std::string text;
  for(const auto& [id, e] : tables){
    text += "Table " + std::to_string(id) + " \"" + e.game->settings().table_name + "\":\n";
    text += e.game->roster();
  }
  return text;
}

bool lobby::unused() const{
  return std::all_of(tables.begin(), tables.end(), [](const auto& t){
    return t.second.permanent && t.second.game->untouched();
  });
}

bool lobby::kick(const std::string& name, int table_id, std::string& error){
  std::vector<int> found;
  for(const auto& [id, e] : tables){
    if(table_id > 0 && id != table_id) continue;
    const table& t = *e.game;
    for(int i = 0; i < t.seat_count(); i++){
      if(t.seat(i).name == name && !t.seat(i).leaving){
        found.push_back(id);
        break;
      }
    }
  }
  if(found.empty()){
    error = "nobody called \"" + name + "\" is seated" +
            (table_id > 0 ? " at table " + std::to_string(table_id) : "") + " (type players to see who is)";
    return false;
  }
  if(found.size() > 1){
    error = "\"" + name + "\" sits at more than one table: kick " + name + " TABLE, e.g. kick " + name + " " +
            std::to_string(found[0]);
    return false;
  }
  bool done = tables[found[0]].game->kick(name, error);
  sync(found[0]);
  return done;
}
