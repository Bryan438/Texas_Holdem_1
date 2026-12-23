#ifndef _TEXT_H_
#define _TEXT_H_

#include <algorithm>
#include <string>

// Texts travel as UTF-8: a Chinese character is three bytes, an emoji four.

// How many characters, not bytes.
inline int characters(const std::string& text){
  return (int)std::count_if(text.begin(), text.end(), [](char c){ return ((unsigned char)c & 0xC0) != 0x80; });
}

const int NAME_MAX_CHARS = 24;

// The name of a player or a table: the spaces around it go. False when what is
// left is not 1 to 24 printable characters.
inline bool clean_name(std::string& name){
  name.erase(0, name.find_first_not_of(' '));
  name.erase(name.find_last_not_of(' ') + 1);
  for(size_t i = 0; i < name.size(); i++){
    unsigned char c = name[i], next = i + 1 < name.size() ? name[i + 1] : 0;
    if(c < 0x20 || c == 0x7f || (c == 0xC2 && next < 0xA0)){   // control characters, the two-byte ones too
      return false;
    }
  }
  return !name.empty() && characters(name) <= NAME_MAX_CHARS;
}

// Filled up with spaces to `width` columns of a terminal, where Chinese,
// Japanese and Korean characters and emoji take two.
inline std::string padded(const std::string& text, int width){
  int columns = 0;
  for(unsigned char c : text){
    if((c & 0xC0) != 0x80){
      columns += c >= 0xE3 && c != 0xEE ? 2 : 1;
    }
  }
  return text + std::string(std::max(0, width - columns), ' ');
}

#endif
