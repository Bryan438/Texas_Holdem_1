#ifndef _TEXT_H_
#define _TEXT_H_

#include <algorithm>
#include <string>

// Texts travel as UTF-8: a Chinese character is three bytes, an emoji four.

// How many characters, not bytes.
inline int characters(const std::string& text){
  return (int)std::count_if(text.begin(), text.end(), [](char c){ return ((unsigned char)c & 0xC0) != 0x80; });
}

// The characters of a text, one number each, and back.
inline std::u32string from_utf8(const std::string& text){
  std::u32string out;
  for(unsigned char c : text){
    if((c & 0xC0) != 0x80) out += c < 0x80 ? c : c < 0xE0 ? c & 0x1F : c < 0xF0 ? c & 0x0F : c & 0x07;
    else if(!out.empty()) out.back() = out.back() << 6 | (c & 0x3F);
  }
  return out;
}

inline std::string to_utf8(const std::u32string& text){
  std::string out;
  for(char32_t c : text){
    if(c < 0x80) out += (char)c;
    else{
      int more = c < 0x800 ? 1 : c < 0x10000 ? 2 : 3;
      out += (char)((more == 1 ? 0xC0 : more == 2 ? 0xE0 : 0xF0) | c >> 6 * more);
      while(more-- > 0) out += (char)(0x80 | (c >> 6 * more & 0x3F));
    }
  }
  return out;
}

// Characters that join or colour the ones around them (a family of emoji, a red
// heart, some Persian words): not seen themselves, but they belong in a name.
inline bool joins(char32_t c){
  return c == 0x200C || c == 0x200D || c == 0xFE0E || c == 0xFE0F || (c >= 0xE0020 && c <= 0xE007F);
}

// Other characters that nobody can see.
inline bool unseen(char32_t c){
  return c == 0xAD || c == 0x34F || c == 0x61C || c == 0x115F || c == 0x1160 || c == 0x17B4 || c == 0x17B5 ||
         (c >= 0x180B && c <= 0x180F) || (c >= 0x200B && c <= 0x200F) || (c >= 0x202A && c <= 0x202E) ||
         (c >= 0x2060 && c <= 0x206F) || c == 0x2800 || c == 0x3164 || (c >= 0xFE00 && c <= 0xFE0F) ||
         c == 0xFEFF || c == 0xFFA0 || (c >= 0xFFF0 && c <= 0xFFFB) || (c >= 0x1D173 && c <= 0x1D17A) ||
         (c >= 0xE0000 && c <= 0xE0FFF);
}

// Spaces of every width, and the ends of lines.
inline bool blank(char32_t c){
  return c == ' ' || c == 0xA0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200A) || c == 0x2028 || c == 0x2029 ||
         c == 0x202F || c == 0x205F || c == 0x3000;
}

// What a name looks like. Two names with the same looks are one and the same to
// everybody at the table, so only one player may have them: characters that
// cannot be seen do not count, and letters of other alphabets that are drawn
// like Latin ones (the first line holds Cyrillic, then Greek ones) count as those.
inline std::u32string looks_of(const std::string& name){
  static const std::u32string twins = U"АВЕКМНОРСТУХІЈЅаеорсухіјѕ" U"ΑΒΕΖΗΙΚΜΝΟΡΤΥΧο" U"l",
                              latin = U"ABEKMHOPCTYXIJSaeopcyxijs" U"ABEZHIKMNOPTYXo" U"I";
  std::u32string looks;
  for(char32_t c : from_utf8(name)){
    size_t twin = twins.find(c);
    if(!joins(c) && !unseen(c)) looks += twin == std::u32string::npos ? c : latin[twin];
  }
  return looks;
}

const int NAME_MAX_CHARS = 24;

// The name of a player or a table: what nobody can see in it goes, and so do the
// spaces around it; one space is left of several. False when what is left is not
// 1 to 24 printable characters.
inline bool clean_name(std::string& name){
  std::u32string kept;
  for(char32_t c : from_utf8(name)){
    if(c < 0x20 || (c >= 0x7F && c < 0xA0)) return false;      // control characters
    if(blank(c)) c = ' ';
    if(c == ' ' ? !kept.empty() && kept.back() != ' ' : joins(c) || !unseen(c)) kept += c;
  }
  if(!kept.empty() && kept.back() == ' ') kept.pop_back();
  name = to_utf8(kept);
  return !looks_of(name).empty() && kept.size() <= NAME_MAX_CHARS;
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
