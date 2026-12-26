#ifndef _TOKEN_H_
#define _TOKEN_H_

#include <random>
#include <string>

// 128 random bits as hex: a secret that proves somebody is who they were, when
// they come back to their seat or to the table they opened.
inline std::string make_token(){
  static const char digits[] = "0123456789abcdef";
  std::random_device rd;
  std::string token;
  for(int i = 0; i < 32; i++){
    token += digits[rd() % 16];
  }
  return token;
}

#endif
