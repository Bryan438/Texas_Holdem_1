#ifndef _TRANSPORT_H_
#define _TRANSPORT_H_

#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include "connection_limits.h"
#include "message_pace.h"
#include "observer.h"
#include "outbox.h"

// The network. Two doors lead to the same table:
//   - a TCP port for the terminal client and bots: one JSON message per line;
//   - a web port for browsers: serves the web client's files over HTTP and
//     carries the same JSON messages over a WebSocket, one per message.
// Every client gets its own read thread; all events are handed to the
// listener one at a time under a single lock, so the game never sees two
// messages at once. What the game sends goes into the client's outbox, which
// has a thread of its own: no client can make the game wait.
class transport: public sender{
  private:
    transport();

    static transport* instance;
    int sockfd;
    observer* p_listener = NULL;
    int web_sockfd = -1;
    std::string web_root;
    bool verbose = true;
    std::mutex dispatch_lock;
    struct client_link{
      bool websocket;           // gets WebSocket frames instead of lines
      outbox out;
      client_link(int fd, bool websocket);
    };
    std::mutex links_lock;
    std::map<int, std::shared_ptr<client_link>> links;   // by socket
    std::string bind_address;   // "" = every address; "127.0.0.1" = this machine only
    std::string web_bind_address;
    bool trust_proxy = false;   // browsers come through our own proxy on this machine

    void accept_loop(int listen_fd, bool web);
    void read_websocket(int client_socket, const std::string& already_read);
    std::shared_ptr<client_link> link_of(int client_socket);
    // The game's own words, as they are, to a client with a link.
    void put(int client_socket, const std::string& data);
    // Not faster than a player plays. False: a flood, hang up.
    bool paced(int client_socket, message_pace& pace, size_t messages);
    void finish(int client_socket);
  public:
    static transport* get_instance();

    int start_server(int port);
    // Open the port, then accept in the background. False: the port could not
    // be opened (the reason is printed).
    bool start_with_thread(int port);
    void read_with_thread(int client_socket);
    void read(int client_socket);
    void disconnect();

    // A client the game may send to from now on, before its on_connect.
    void open_link(int client_socket, bool websocket);

    // Browsers: serve the files in `root` and accept WebSocket connections.
    int start_web_server(int port, const std::string& root);
    bool start_web_with_thread(int port, const std::string& root);
    void set_web_root(const std::string& root){ web_root = root; }
    // Which version of the web page the files in `root` are: a few letters and
    // digits that are different as soon as one of the files is. "" without files.
    static std::string page_version(const std::string& root);
    // One browser connection: answers a file request, or becomes a WebSocket.
    void serve_http(int client_socket);

    // On the internet: how many connections, in all and per address.
    connection_limits limits;
    // Listen on one address only (e.g. 127.0.0.1 behind a reverse proxy).
    void set_bind(const std::string& game, const std::string& web){ bind_address = game; web_bind_address = web; }
    // Browsers arrive through a proxy on this machine that says who they are
    // (X-Forwarded-For): count them under that address.
    void set_trust_proxy(bool trust){ trust_proxy = trust; }

    void set_listener(observer* ob);
    void set_verbose(bool v){verbose = v;};

    // Run `fn` while holding the same lock as message handling (for timers).
    void run_locked(const std::function<void()>& fn);

    // One message to a client, as a line or as a WebSocket frame.
    virtual void send_line(int client_socket, const std::string& line);
};

#endif
