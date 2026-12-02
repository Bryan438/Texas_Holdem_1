// A bot as a filter, for playing it against programs elsewhere (rl/slumbot.py):
// one JSON message per line in, one per line out.
//
//   {"type":"state", ...}          the same state message the server sends a
//                                  seat on its turn -> {"action":"raise","amount":600}
//   {"type":"hand_summary", ...}   a finished hand (players and actions, as in
//                                  a hand record), so the bot learns the
//                                  others' habits -> {"ok":true}
//
// Anything else gets {"error":"..."}. Nothing is printed except the replies.
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <random>
#include <string>
#include "bot.h"
#include "opponent_stats.h"
#include "rl_policy.h"

static void usage(const char* program){
  printf("Usage: %s [options]\n"
         "Reads one JSON message per line and answers each with one line: a state\n"
         "message (as the server sends a seat on its turn) gets the bot's move, a\n"
         "hand_summary is remembered (the bot keeps statistics on the others).\n\n"
         "Options:\n"
         "  --style STYLE  how the bot plays (default rl). Styles: %s\n"
         "  --model FILE   the network the \"rl\" style plays with (default: the built-in one)\n"
         "  --no-reads     keep no statistics on the others\n"
         "  --seed N       seed for the bot's random choices (default 1)\n",
         program, bot_style_list());
}

int main(int argc, char* argv[]){
  bot_style style = bot_style::RL;
  bool reads_on = true;
  unsigned seed = 1;
  for(int i = 1; i < argc; i++){
    std::string arg = argv[i];
    bool has_value = i + 1 < argc;
    if(arg == "--help" || arg == "-h"){
      usage(argv[0]);
      return 0;
    }
    else if(arg == "--no-reads") reads_on = false;
    else if(arg == "--style" && has_value){
      if(!parse_bot_style(argv[++i], style)){
        fprintf(stderr, "Unknown style. Styles: %s\n", bot_style_list());
        return 1;
      }
    }
    else if(arg == "--model" && has_value){
      std::string error;
      if(!rl_use_model_file(argv[++i], error)){
        fprintf(stderr, "%s\n", error.c_str());
        return 1;
      }
    }
    else if(arg == "--seed" && has_value) seed = (unsigned)strtoul(argv[++i], nullptr, 10);
    else{
      usage(argv[0]);
      return 1;
    }
  }
  if(style == bot_style::RL && rl_current_model() == nullptr){
    fprintf(stderr, "The \"rl\" style needs a trained network: pass --model FILE.\n");
    return 1;
  }

  std::mt19937 rng(seed);
  opponent_tracker reads;
  std::string line;
  while(std::getline(std::cin, line)){
    if(line.empty()) continue;
    json msg = json::parse(line, nullptr, false);
    json reply;
    if(msg.is_discarded() || !msg.is_object()){
      reply = {{"error", "not a JSON object"}};
    }
    else if(msg.value("type", "") == "state"){
      if(!msg.contains("actions") || !msg["actions"].is_object()){
        reply = {{"error", "a state needs \"actions\": it must be this seat's turn"}};
      }
      else{
        bot_move move = decide(msg, style, rng, nullptr, reads_on ? &reads : nullptr);
        reply = {{"action", move.action}};
        if(move.action == "raise") reply["amount"] = move.amount;
      }
    }
    else if(msg.value("type", "") == "hand_summary"){
      reads.add_hand(msg);
      reply = {{"ok", true}};
    }
    else{
      reply = {{"error", "expected type state or hand_summary"}};
    }
    std::cout << reply.dump() << std::endl;
  }
  return 0;
}
