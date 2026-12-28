#ifndef _DECK_OF_CARD_H_
#define _DECK_OF_CARD_H_
#include <random>
#include "card.h"

class deck_of_card{
  private:
    Card* cards[52];
    std::mt19937 rng;            // only once seeded
    bool repeatable = false;
  public:
    deck_of_card();
    ~deck_of_card();

    Card* get_card(int index);
    // Every card anew from the operating system's random numbers, so that nobody
    // can work out the cards to come from the ones they have seen.
    void shuffle();
    // Same seed, same sequence of decks: for reproducible bot matches and tests.
    void seed(unsigned value);
    void show();
};

#endif
