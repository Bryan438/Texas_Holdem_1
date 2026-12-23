#ifndef _OUTBOX_H_
#define _OUTBOX_H_

#include <chrono>
#include <condition_variable>
#include <deque>
#include <functional>
#include <mutex>
#include <string>
#include <thread>

// What is on its way to one client. The game only drops messages in here and
// goes on; a thread of the client's own sends them, one after the other. So a
// client that stops reading (a phone in a tunnel, or someone who means harm)
// holds up nobody else. One that falls too far behind is cut off: a player's
// seat waits for them as after any lost connection.
class outbox{
  public:
    static constexpr size_t MAX_WAITING = 256 * 1024;   // bytes; a full table's state is about 4 KB
    static constexpr int GOODBYE_SECONDS = 2;

    // deliver: send all of this, waiting as long as it takes; false = no use, the
    // connection is gone. cut: end the connection. Both may be called from any thread.
    outbox(std::function<bool(const std::string&)> deliver, std::function<void()> cut)
      : deliver(deliver), cut(cut), sending([this]{ run(); }){}

    ~outbox(){ finish(); }

    // Never waits.
    void put(std::string data){
      std::lock_guard<std::mutex> hold(lock);
      if(closed){
        return;
      }
      waiting += data.size();
      if(waiting > MAX_WAITING){
        close();
        return;
      }
      queue.push_back(std::move(data));
      changed.notify_all();
    }

    // Nothing more will come: send what is left, if that does not take long, and stop.
    void finish(){
      {
        std::unique_lock<std::mutex> hold(lock);
        ending = true;
        changed.notify_all();
        if(!changed.wait_for(hold, std::chrono::seconds(GOODBYE_SECONDS), [this]{ return closed; })){
          close();
        }
      }
      if(sending.joinable()){
        sending.join();
      }
    }

  private:
    std::function<bool(const std::string&)> deliver;
    std::function<void()> cut;
    std::mutex lock;
    std::condition_variable changed;
    std::deque<std::string> queue;
    size_t waiting = 0;      // bytes in the queue and being sent
    bool ending = false;     // stop once the queue is empty
    bool closed = false;     // stop now, take nothing more
    std::thread sending;     // last: it uses everything above

    // With `lock` held.
    void close(){
      closed = true;
      queue.clear();
      cut();
      changed.notify_all();
    }

    void run(){
      std::unique_lock<std::mutex> hold(lock);
      while(true){
        changed.wait(hold, [this]{ return closed || ending || !queue.empty(); });
        if(closed || queue.empty()){
          closed = true;
          changed.notify_all();
          return;
        }
        std::string data = std::move(queue.front());
        queue.pop_front();
        hold.unlock();
        bool sent = deliver(data);
        hold.lock();
        waiting -= data.size();
        if(!sent && !closed){
          close();
        }
      }
    }
};

#endif
