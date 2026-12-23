#ifndef _MESSAGE_PACE_H_
#define _MESSAGE_PACE_H_

#include <algorithm>
#include <cstdint>

// How fast one connection's messages are taken in. A few at once are normal (a
// page that comes back sends two or three), and nobody plays faster than
// PER_SECOND. More than that waits, so that a flood does not keep everyone
// else from being heard; far more than that is no player.
class message_pace{
  public:
    static constexpr int AT_ONCE = 60;
    static constexpr int PER_SECOND = 20;
    static constexpr int TOO_LONG_MS = 1000;

    // `count` messages came in at `now` (ms): how long to wait before handling
    // them. More than TOO_LONG_MS: hang up.
    int64_t wait_ms(int count, int64_t now){
      if(last >= 0){
        allowed = std::min<double>(AT_ONCE, allowed + (now - last) * PER_SECOND / 1000.0);
      }
      last = now;
      allowed -= count;
      return allowed >= 0 ? 0 : (int64_t)(-allowed * 1000 / PER_SECOND);
    }

  private:
    double allowed = AT_ONCE;
    int64_t last = -1;
};

#endif
