import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDurakPublicState,
  parseDurakStoreAction,
} from "./durak-store";
import type { DurakCard, DurakGameState } from "./durak-types";

function card(id: string, suit: "spades" | "hearts", rank: 6 | 7): DurakCard {
  return { id, suit, rank };
}

test("public state exposes only the viewer's cards", () => {
  const ownCard = card("spades_6", "spades", 6);
  const opponentCard = card("hearts_7", "hearts", 7);
  const trumpCard = card("hearts_6", "hearts", 6);
  const state: DurakGameState = {
    hands: [[ownCard], [opponentCard]],
    deck: [card("spades_7", "spades", 7)],
    discardPile: [],
    trumpSuit: "hearts",
    trumpCard,
    table: [],
    attackerSeat: 0,
    defenderSeat: 1,
    battleLimit: 6,
    phase: "attacking",
    winnerSeat: null,
  };

  const publicState = buildDurakPublicState({
    roomId: "ROOM123",
    gameStatus: "playing",
    gamePhase: "attacking",
    state,
    viewerSeat: 0,
    version: 4,
    winnerUserId: null,
    playerIds: ["user-0", "user-1"],
  });

  assert.deepEqual(publicState.ownCards, [ownCard]);
  assert.equal(publicState.opponentCardCount, 1);
  assert.equal(publicState.deckCardCount, 1);
  assert.equal(publicState.winnerSeat, null);
  assert.equal("cards" in publicState, false);
});

test("public state for the second viewer hides the first player's cards", () => {
  const state: DurakGameState = {
    hands: [
      [card("spades_6", "spades", 6), card("spades_7", "spades", 7)],
      [card("hearts_6", "hearts", 6)],
    ],
    deck: [],
    discardPile: [card("hearts_7", "hearts", 7)],
    trumpSuit: "hearts",
    trumpCard: card("hearts_6", "hearts", 6),
    table: [],
    attackerSeat: 0,
    defenderSeat: 1,
    battleLimit: 1,
    phase: "attacking",
    winnerSeat: null,
  };

  const publicState = buildDurakPublicState({
    roomId: "ROOM123",
    gameStatus: "playing",
    gamePhase: "attacking",
    state,
    viewerSeat: 1,
    version: 8,
    winnerUserId: null,
    playerIds: ["user-0", "user-1"],
  });

  assert.equal(publicState.ownCards.length, 1);
  assert.equal(publicState.opponentCardCount, 2);
  assert.equal(publicState.discardCardCount, 1);
  assert.equal(publicState.deckCardCount, 0);
});

test("strict move parser accepts valid actions", () => {
  assert.deepEqual(
    parseDurakStoreAction({
      action: "attack",
      version: 3,
      cardIds: ["spades_6", "clubs_6"],
    }),
    {
      action: "attack",
      version: 3,
      cardIds: ["spades_6", "clubs_6"],
    },
  );
  assert.deepEqual(
    parseDurakStoreAction({
      action: "finish_defense",
      version: 7,
    }),
    { action: "finish_defense", version: 7 },
  );
});

test("strict move parser rejects unknown fields and wrong types", () => {
  assert.equal(
    parseDurakStoreAction({
      action: "take",
      version: 2,
      cardId: "spades_6",
    }),
    null,
  );
  assert.equal(
    parseDurakStoreAction({
      action: "throw",
      version: "2",
      cardId: "spades_6",
    }),
    null,
  );
  assert.equal(
    parseDurakStoreAction({
      action: "attack",
      version: 2,
      cardIds: ["spades_6", "spades_6"],
    }),
    null,
  );
  assert.equal(
    parseDurakStoreAction({
      action: "unknown",
      version: 2,
    }),
    null,
  );
});
