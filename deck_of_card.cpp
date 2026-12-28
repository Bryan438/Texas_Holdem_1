#include <iostream>
#include <string.h>
#include <algorithm>
#include <random>
#include "card.h"
#include "deck_of_card.h"

deck_of_card::deck_of_card(){
  card_suit suit;
  for(int i = 2; i <= 14; i++){
    for(int j = 1; j <= 4; j++){
      if(j == 1){
        suit = Diamond;
      }
      else if(j == 2){
        suit = Club;
      }
      else if(j == 3){
        suit = Heart;
      }
      else{
        suit = Spade;
      }
      cards[(i * 4 + j) - 9] = new Card(suit,i);
    }
  }
}

// A generator started from one number is not enough here: there are only some
// four billion of them, and a computer that knows one hand (its own two cards and
// the board) finds the right one in minutes, and with it every card to come.
void deck_of_card::shuffle(){
  if(repeatable){
    std::shuffle(cards, cards + 52, rng);
    return;
  }
  std::random_device system;
  std::shuffle(cards, cards + 52, system);
}

void deck_of_card::seed(unsigned value){
  rng.seed(value);
  repeatable = true;
}

deck_of_card::~deck_of_card(){
  for(int i = 0; i < 52; i++){
    delete cards[i];
  }
}

void deck_of_card::show(){
  for(int i = 0; i < 52; i++){
    cards[i]->show();
  }
}

Card* deck_of_card::get_card(int index){
  return cards[index];
}
  
  
