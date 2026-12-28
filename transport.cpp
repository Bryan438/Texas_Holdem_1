#include <cerrno>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <map>
#include <signal.h>
#include <sstream>
#include <sys/socket.h>
#include <sys/time.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <chrono>
#include <thread>
#include <vector>
#include "transport.h"
#include "line_buffer.h"
#include "websocket.h"

transport* transport::instance = NULL;

transport::transport(){
  sockfd = -1;
  // A client that disconnects must not kill the server on the next send().
  signal(SIGPIPE, SIG_IGN);
}

transport* transport::get_instance(){
  if(instance == NULL){
    instance = new transport();
  }
  return instance;
}

// send() may write only part of the buffer; keep going until it is all out.
static bool send_all(int client_socket, const std::string& data){
  size_t sent = 0;
  while(sent < data.size()){
    ssize_t n = send(client_socket, data.data() + sent, data.size() - sent, 0);
    if(n <= 0){
      return false;
    }
    sent += n;
  }
  return true;
}

static int listen_on(int port, const std::string& address){
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  if(fd == -1){
    printf("Create socket failed\n");
    return -1;
  }
  int reuse = 1;
  setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));

  sockaddr_in addr;
  memset(&addr, 0, sizeof(addr));
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = INADDR_ANY;
  addr.sin_port = htons(port);
  if(!address.empty() && inet_pton(AF_INET, address.c_str(), &addr.sin_addr) != 1){
    printf("Not an IPv4 address to listen on: %s\n", address.c_str());
    close(fd);
    return -1;
  }

  if(bind(fd, (struct sockaddr*)&addr, sizeof(addr)) < 0){
    if(errno == EADDRINUSE){
      printf("Port %d is already in use: is another thserver still running?\n", port);
    }
    else{
      printf("Cannot use port %d: %s\n", port, strerror(errno));
    }
    close(fd);
    return -1;
  }
  if(listen(fd, 16) < 0){
    printf("Listen failed\n");
    close(fd);
    return -1;
  }
  return fd;
}

void transport::accept_loop(int listen_fd, bool web){
  while(true){
    sockaddr_in client_addr;
    socklen_t addrlen = sizeof(client_addr);
    int client_socket = accept(listen_fd, (struct sockaddr*)&client_addr, &addrlen);
    if(client_socket < 0){
      continue;
    }
    // A client that takes nothing for this long is as good as gone.
    timeval timeout = {10, 0};
    setsockopt(client_socket, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
    // Notice a peer that vanished without closing (a phone that lost its signal).
    int on = 1;
    setsockopt(client_socket, SOL_SOCKET, SO_KEEPALIVE, &on, sizeof(on));
#ifdef TCP_KEEPIDLE
    int idle = 60, interval = 15, probes = 4;
    setsockopt(client_socket, IPPROTO_TCP, TCP_KEEPIDLE, &idle, sizeof(idle));
    setsockopt(client_socket, IPPROTO_TCP, TCP_KEEPINTVL, &interval, sizeof(interval));
    setsockopt(client_socket, IPPROTO_TCP, TCP_KEEPCNT, &probes, sizeof(probes));
#endif

    // Too many open already, in all or from this address: turn it away. Behind
    // our own proxy every browser comes from 127.0.0.1; it is counted under
    // its real address once its request says what that is.
    std::string address = inet_ntoa(client_addr.sin_addr);
    bool proxied = web && trust_proxy && address == "127.0.0.1";
    if(!limits.admit(client_socket, proxied ? "" : address)){
      send_all(client_socket, web ? http_response(503, "text/plain; charset=utf-8", "Too many connections\n")
                                  : "{\"type\":\"error\",\"code\":\"too_many\",\"message\":\"too many connections\"}\n");
      close(client_socket);
      continue;
    }

    if(web){
      // Most of these are file requests: the game hears about a browser only
      // once it has opened a WebSocket.
      std::thread(&transport::serve_http, this, client_socket).detach();
      continue;
    }
    printf("Client %d connected from %s\n", client_socket, inet_ntoa(client_addr.sin_addr));
    open_link(client_socket, false);
    run_locked([&]{
      if(p_listener) p_listener->on_connect(client_socket);
    });
    read_with_thread(client_socket);
  }
}

int transport::start_server(int port){
  sockfd = listen_on(port, bind_address);
  if(sockfd == -1){
    return -1;
  }
  printf("Listening on port %d\n", port);
  accept_loop(sockfd, false);
  return 0;
}

// Open the port here, so a port that is taken is reported to the caller
// instead of silently ending a background thread.
bool transport::start_with_thread(int port){
  sockfd = listen_on(port, bind_address);
  if(sockfd == -1){
    return false;
  }
  printf("Listening on port %d\n", port);
  std::thread(&transport::accept_loop, this, sockfd, false).detach();
  return true;
}

int transport::start_web_server(int port, const std::string& root){
  web_root = root;
  web_sockfd = listen_on(port, web_bind_address);
  if(web_sockfd == -1){
    return -1;
  }
  accept_loop(web_sockfd, true);
  return 0;
}

bool transport::start_web_with_thread(int port, const std::string& root){
  web_sockfd = listen_on(port, web_bind_address);
  if(web_sockfd == -1){
    return false;
  }
  web_root = root;
  std::thread(&transport::accept_loop, this, web_sockfd, true).detach();
  return true;
}

std::string transport::page_version(const std::string& root){
  std::map<std::string, std::string> files;    // in the order of their names
  std::error_code error;
  for(const auto& entry : std::filesystem::directory_iterator(root, error)){
    std::string name = entry.path().filename().string();
    if(name[0] != '.' && entry.is_regular_file(error)){
      std::stringstream content;
      content << std::ifstream(entry.path(), std::ios::binary).rdbuf();
      files[name] = content.str();
    }
  }
  if(files.empty()){
    return "";
  }
  std::string all;
  for(const auto& [name, content] : files){
    all += name + " " + std::to_string(content.size()) + "\n" + content;
  }
  std::string version;
  for(unsigned char byte : sha1(all).substr(0, 6)){
    char hex[3];
    snprintf(hex, sizeof(hex), "%02x", byte);
    version += hex;
  }
  return version;
}

void transport::read_with_thread(int client_socket){
  std::thread t(&transport::read, this, client_socket);
  t.detach();
}

// ---------------------------------------------------------------- one client

transport::client_link::client_link(int fd, bool ws)
  : websocket(ws),
    out([fd](const std::string& data){ return send_all(fd, data); },
        [fd]{
          printf("Cannot send to client %d, disconnecting it\n", fd);
          shutdown(fd, SHUT_RDWR);   // its read thread sees the end and tidies up
        }){}

void transport::open_link(int client_socket, bool websocket){
  auto link = std::make_shared<client_link>(client_socket, websocket);
  std::lock_guard<std::mutex> guard(links_lock);
  links[client_socket] = link;
}

std::shared_ptr<transport::client_link> transport::link_of(int client_socket){
  std::lock_guard<std::mutex> guard(links_lock);
  auto it = links.find(client_socket);
  return it == links.end() ? nullptr : it->second;
}

void transport::put(int client_socket, const std::string& data){
  if(auto link = link_of(client_socket)){
    link->out.put(data);
  }
}

bool transport::paced(int client_socket, message_pace& pace, size_t messages){
  using namespace std::chrono;
  int64_t now = duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
  int64_t wait = pace.wait_ms((int)messages, now);
  if(wait > message_pace::TOO_LONG_MS){
    printf("Client %d floods the server, disconnecting\n", client_socket);
    return false;
  }
  if(wait > 0){
    std::this_thread::sleep_for(milliseconds(wait));
  }
  return true;
}

void transport::read(int client_socket){
  line_buffer buffer;
  message_pace pace;
  char chunk[4096];
  std::vector<std::string> lines;

  while(true){
    int n = recv(client_socket, chunk, sizeof(chunk), 0);
    if(n <= 0){
      break;
    }
    lines.clear();
    bool ok = buffer.feed(chunk, n, lines);
    if(!paced(client_socket, pace, lines.size())){
      break;
    }
    for(const std::string& line : lines){
      if(verbose){
        printf("<- %d: %s\n", client_socket, line.c_str());
      }
      run_locked([&]{
        if(p_listener) p_listener->on_message(client_socket, line);
      });
    }
    if(!ok){
      printf("Client %d sent a line that is too long, disconnecting\n", client_socket);
      break;
    }
  }
  finish(client_socket);
}

// Tell the game first, then close: once closed the fd number can be reused
// by a new connection.
void transport::finish(int client_socket){
  run_locked([&]{
    if(p_listener) p_listener->on_disconnect(client_socket);
  });
  std::shared_ptr<client_link> link = link_of(client_socket);
  {
    std::lock_guard<std::mutex> guard(links_lock);
    links.erase(client_socket);
  }
  if(link){
    link->out.finish();            // a goodbye may still be on its way
  }
  limits.release(client_socket);   // before close: the number may be reused at once
  close(client_socket);
  printf("Client %d disconnected\n", client_socket);
}

// ---------------------------------------------------------------- browsers

void transport::serve_http(int client_socket){
  // A browser sends its request right away; do not let a silent connection
  // hold a thread forever.
  timeval wait = {10, 0};
  setsockopt(client_socket, SOL_SOCKET, SO_RCVTIMEO, &wait, sizeof(wait));

  std::string head;
  char chunk[4096];
  size_t end;
  while((end = head.find("\r\n\r\n")) == std::string::npos){
    int n = head.size() > 16 * 1024 ? 0 : recv(client_socket, chunk, sizeof(chunk), 0);
    if(n <= 0){
      limits.release(client_socket);
      close(client_socket);
      return;
    }
    head.append(chunk, n);
  }
  std::string after = head.substr(end + 4);   // a WebSocket frame may follow at once
  head.resize(end + 4);

  http_request request;
  std::string answer;
  if(!parse_http_request(head, request)){
    answer = http_response(400, "text/plain; charset=utf-8", "Bad request\n");
  }
  else if(request.method != "GET"){
    answer = http_response(405, "text/plain; charset=utf-8", "Only GET is supported\n");
  }
  else if(is_websocket_upgrade(request)){
    // Behind our proxy: who is this browser really?
    std::string from = trust_proxy ? forwarded_client(request.header("x-forwarded-for")) : "";
    if(!same_origin(request)){
      answer = http_response(403, "text/plain; charset=utf-8",
                             "Open the game from this server's own page\n");
    }
    else if(!limits.rekey(client_socket, from)){
      answer = http_response(503, "text/plain; charset=utf-8", "Too many connections from your address\n");
    }
    else if(send_all(client_socket, websocket_accept_response(request))){
      timeval none = {0, 0};
      setsockopt(client_socket, SOL_SOCKET, SO_RCVTIMEO, &none, sizeof(none));
      open_link(client_socket, true);
      printf("Client %d connected from a browser%s\n", client_socket, from.empty() ? "" : (" (" + from + ")").c_str());
      run_locked([&]{
        if(p_listener) p_listener->on_connect(client_socket);
      });
      read_websocket(client_socket, after);
      return;
    }
  }
  else{
    std::string relative;
    std::ifstream file;
    if(!web_root.empty() && web_file_path(request.target, relative)){
      file.open(web_root + "/" + relative, std::ios::binary);
    }
    if(file.is_open()){
      std::stringstream body;
      body << file.rdbuf();
      answer = http_response(200, content_type_for(relative), body.str());
    }
    else{
      answer = http_response(404, "text/plain; charset=utf-8", "Not found\n");
    }
  }
  send_all(client_socket, answer);
  limits.release(client_socket);
  close(client_socket);
}

void transport::read_websocket(int client_socket, const std::string& already_read){
  ws_decoder decoder;
  message_pace pace;
  std::vector<ws_message> messages;
  char chunk[4096];
  bool open = decoder.feed(already_read.data(), already_read.size(), messages);

  while(open && paced(client_socket, pace, messages.size())){
    for(const ws_message& m : messages){
      if(m.opcode == WS_TEXT){
        std::string line = m.payload;
        while(!line.empty() && (line.back() == '\n' || line.back() == '\r')){
          line.pop_back();
        }
        if(line.empty()){
          continue;
        }
        if(verbose){
          printf("<- %d: %s\n", client_socket, line.c_str());
        }
        run_locked([&]{
          if(p_listener) p_listener->on_message(client_socket, line);
        });
      }
      else if(m.opcode == WS_PING){
        put(client_socket, websocket_frame(m.payload, WS_PONG));
      }
      else if(m.opcode == WS_CLOSE || m.opcode == WS_BINARY){
        put(client_socket, websocket_frame("", WS_CLOSE));
        open = false;
        break;
      }
    }
    if(!open){
      break;
    }
    int n = recv(client_socket, chunk, sizeof(chunk), 0);
    if(n <= 0){
      break;
    }
    messages.clear();
    open = decoder.feed(chunk, n, messages);
    if(!open){
      printf("Client %d broke the WebSocket protocol, disconnecting\n", client_socket);
    }
  }
  finish(client_socket);
}

void transport::disconnect(){
  if(sockfd != -1){
    close(sockfd);
    sockfd = -1;
  }
  if(web_sockfd != -1){
    close(web_sockfd);
    web_sockfd = -1;
  }
}

void transport::set_listener(observer* ob){
  p_listener = ob;
}

void transport::run_locked(const std::function<void()>& fn){
  std::lock_guard<std::mutex> guard(dispatch_lock);
  fn();
}

void transport::send_line(int client_socket, const std::string& line){
  if(client_socket < 0){
    return;
  }
  if(verbose){
    printf("-> %d: %s\n", client_socket, line.c_str());
  }
  if(auto link = link_of(client_socket)){
    link->out.put(link->websocket ? websocket_frame(line) : line + "\n");
  }
}
