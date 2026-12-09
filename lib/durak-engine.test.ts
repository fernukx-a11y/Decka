import assert from "node:assert/strict";
import test from "node:test";

import {
  applyAttack,
  applyDefense,
  applyThrowIn,
  canDefendCard,
  createDeck,
  determineWinner,
  finishSuccessfulDefense,
  finishThrowingIn,
  initializeDurakGame,
  isAttackAllowed,
  isDefenseAllowed,
  isThrowAllowed,
  refillHands,
  shuffleDeck,
  takeCards,
  findFirstAttacker,
} from "./durak-engine";
import type {
  DurakCard,
  DurakGameState,
  DurakRank,
  DurakSuit,
} from "./durak-types";

function card(suit: DurakSuit, rank: DurakRank): DurakCard {
  return { id: `${suit}_${rank}`, suit, rank };
}

function emptyState(
  overrides: Partial<DurakGameState> = {},
): DurakGameState {
  const trumpCard = card("hearts", 6);
  return {
    hands: [[], []],
    deck: [],
    discardPile: [],
    trumpSuit: "hearts",
    trumpCard,
    table: [],
    attackerSeat: 0,
    defenderSeat: 1,
    battleLimit: 6,
    phase: "attacking",
    winnerSeat: null,
    ...overrides,
  };
}

test("creates a deck of 36 unique cards", () => {
  const deck = createDeck();

  assert.equal(deck.length, 36);
  assert.equal(new Set(deck.map((item) => item.id)).size, 36);
});

test("shuffleDeck produces a permutation and does not mutate the source", () => {
  const deck = createDeck();
  const original = [...deck];
  let seed = 123456;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  const shuffled = shuffleDeck(deck, random);

  assert.deepEqual(deck, original);
  assert.equal(shuffled.length, 36);
  assert.equal(
    new Set(shuffled.map((item) => item.id)).size,
    36,
  );
  assert.notDeepEqual(shuffled, deck);
});

test("initializes six cards per hand and leaves 24 cards in or above the trump", () => {
  const state = initializeDurakGame(() => 0.42);

  assert.equal(state.hands[0].length, 6);
  assert.equal(state.hands[1].length, 6);
  assert.equal(state.deck.length, 24);
  assert.equal(state.deck[state.deck.length - 1].id, state.trumpCard.id);
  assert.equal(state.trumpSuit, state.trumpCard.suit);
});

test("chooses the first attacker by the lowest trump card", () => {
  const six = card("hearts", 6);
  const eight = card("hearts", 8);
  const hands: [DurakCard[], DurakCard[]] = [
    [card("spades", 14), eight],
    [card("clubs", 10), six],
  ];

  assert.equal(findFirstAttacker(hands, "hearts"), 1);
});

test("attack rejects an over-limit attack and accepts matching-rank cards", () => {
  const hand: DurakCard[] = [
    card("clubs", 6),
    card("spades", 6),
    card("diamonds", 7),
  ];
  const state = emptyState({
    hands: [hand, [card("hearts", 9), card("spades", 10)]],
    battleLimit: 2,
  });

  assert.equal(isAttackAllowed(state, 0, [hand[0], hand[1], hand[2]]), false);

  state.hands[1];
  const firstAttack = applyAttack(state, 0, [hand[0], hand[1]]);
  assert.equal(firstAttack.ok, true);
  assert.equal(firstAttack.state.table.length, 2);
});

test("subsequent attack cards must match a rank already on the table", () => {
  const attackSix = card("clubs", 6);
  const state = emptyState({
    hands: [
      [attackSix, card("spades", 7)],
      [card("diamonds", 9)],
    ],
    table: [{ attack: attackSix, defense: null }],
  });

  assert.equal(
    isAttackAllowed(state, 0, [card("spades", 7)]),
    false,
  );
  assert.equal(
    isAttackAllowed(
      emptyState({
        hands: [
          [attackSix, card("spades", 6)],
          [card("diamonds", 9)],
        ],
        table: [{ attack: attackSix, defense: null }],
      }),
      0,
      [card("spades", 6)],
    ),
    true,
  );
});

test("defense accepts same-suit higher ranks and stronger trumps", () => {
  const attack = card("clubs", 9);
  assert.equal(canDefendCard(emptyState(), attack, card("clubs", 10)), true);
  assert.equal(canDefendCard(emptyState(), attack, card("clubs", 8)), false);
  assert.equal(canDefendCard(emptyState(), attack, card("hearts", 6)), true);

  const trumpAttack = card("hearts", 6);
  assert.equal(
    canDefendCard(emptyState(), trumpAttack, card("hearts", 7)),
    true,
  );
  assert.equal(
    canDefendCard(emptyState(), trumpAttack, card("clubs", 14)),
    false,
  );
});

test("server-style defense checks require the defender and an undefended card", () => {
  const attack = card("clubs", 9);
  const defense = card("clubs", 10);
  const state = emptyState({
    hands: [
      [attack],
      [defense],
    ],
    table: [{ attack, defense: null }],
    phase: "defending",
  });

  assert.equal(isDefenseAllowed(state, 1, attack.id, defense.id), true);
  assert.equal(isDefenseAllowed(state, 0, attack.id, defense.id), false);

  const result = applyDefense(state, 1, attack.id, defense.id);
  assert.equal(result.ok, true);
  assert.equal(result.state.hands[1].length, 0);
  assert.equal(result.state.table[0].defense?.id, defense.id);
});

test("throwing-in is allowed only for matching ranks and the battle limit", () => {
  const attack = card("clubs", 6);
  const matching = card("diamonds", 6);
  const state = emptyState({
    hands: [
      [matching, card("spades", 10)],
      [card("hearts", 7)],
    ],
    table: [{ attack, defense: null }],
    battleLimit: 6,
  });

  assert.equal(isThrowAllowed(state, 0, matching), true);
  assert.equal(isThrowAllowed(state, 1, card("hearts", 7)), false);

  const thrown = applyThrowIn(state, 0, matching);
  assert.equal(thrown.ok, true);
  assert.equal(thrown.state.table.length, 2);

  const limitState = emptyState({
    hands: [[matching], [card("hearts", 7)]],
    table: [
      { attack, defense: null },
      { attack: card("clubs", 7), defense: null },
    ],
    battleLimit: 2,
  });
  assert.equal(isThrowAllowed(limitState, 0, matching), false);
});

test("throwing-in must be completed before successful defense", () => {
  const attack = card("clubs", 6);
  const state = emptyState({
    hands: [[attack], [card("hearts", 7)]],
    table: [{ attack, defense: null }],
  });

  const completed = finishThrowingIn(state, 0);
  assert.equal(completed.ok, true);
  assert.equal(completed.state.phase, "defending");
  assert.equal(finishThrowingIn(state, 1).ok, false);
});

test("taking cards keeps the original attacker entitled to the next first attack", () => {
  const attack = card("clubs", 6);
  const state = emptyState({
    hands: [
      [attack],
      [card("spades", 7)],
    ],
    table: [{ attack, defense: null }],
    phase: "defending",
  });

  const taken = takeCards(state, 1);
  assert.equal(taken.ok, true);
  assert.equal(taken.state.attackerSeat, 0);
  assert.equal(taken.state.defenderSeat, 1);
  assert.equal(taken.state.table.length, 0);
  assert.equal(taken.state.hands[1].some((item) => item.id === attack.id), true);
});

test("successful defense is separate and passes the turn to the defender", () => {
  const attack = card("clubs", 6);
  const defense = card("clubs", 7);
  const state = emptyState({
    hands: [
      [attack],
      [defense],
    ],
    table: [{ attack, defense }],
    phase: "defending",
  });

  const unfinished = finishSuccessfulDefense(emptyState({
    hands: [[attack], [defense]],
    table: [{ attack, defense: null }],
    phase: "defending",
  }));
  assert.equal(unfinished.ok, false);

  const completed = finishSuccessfulDefense(state);
  assert.equal(completed.ok, true);
  assert.equal(completed.state.attackerSeat, 1);
  assert.equal(completed.state.defenderSeat, 0);
  assert.equal(completed.state.table.length, 0);
  assert.equal(completed.state.discardPile.length, 2);
});

test("refillHands draws to six and includes the open trump at the bottom", () => {
  const trump = card("hearts", 6);
  const state = emptyState({
    hands: [
      [card("clubs", 7), card("clubs", 8), card("clubs", 9), card("diamonds", 7), card("diamonds", 8)],
      [card("diamonds", 9), card("diamonds", 10), card("diamonds", 11), card("diamonds", 12), card("diamonds", 13), card("spades", 14)],
    ],
    deck: [trump],
  });

  const refilled = refillHands(state, [0, 1]);
  assert.equal(refilled.hands[0].length, 6);
  assert.equal(refilled.hands[0].some((item) => item.id === trump.id), true);
  assert.equal(refilled.deck.length, 0);
});

test("winner is determined when one player is empty and the deck is empty", () => {
  assert.equal(determineWinner(emptyState({
    hands: [[card("clubs", 6)], []],
  })), 1);

  assert.equal(determineWinner(emptyState({
    hands: [[], [card("clubs", 6)]],
  })), 0);

  assert.equal(determineWinner(emptyState({
    hands: [[], [card("clubs", 6)]],
    deck: [card("hearts", 6)],
  })), null);
});

test("a final successful defense sets the winner after the cards run out", () => {
  const attack = card("clubs", 6);
  const defense = card("clubs", 7);
  const state = emptyState({
    hands: [[card("spades", 8)], []],
    deck: [],
    table: [{ attack, defense }],
    phase: "defending",
  });

  const result = finishSuccessfulDefense(state);

  assert.equal(result.ok, true);
  assert.equal(result.state.phase, "finished");
  assert.equal(result.state.winnerSeat, 1);
});
