import type {
  DurakCard,
  DurakGameState,
  DurakMoveResult,
  DurakRank,
  DurakSeat,
  DurakSuit,
  DurakTablePair,
} from "./durak-types";

export const DURAK_SUITS: readonly DurakSuit[] = [
  "spades",
  "clubs",
  "diamonds",
  "hearts",
];

export const DURAK_RANKS: readonly DurakRank[] = [
  6, 7, 8, 9, 10, 11, 12, 13, 14,
];

export function cardId(suit: DurakSuit, rank: DurakRank): string {
  return `${suit}_${rank}`;
}

export function createDeck(): DurakCard[] {
  return DURAK_SUITS.flatMap((suit) =>
    DURAK_RANKS.map((rank) => ({
      id: cardId(suit, rank),
      suit,
      rank,
    })),
  );
}

export function shuffleDeck(
  deck: readonly DurakCard[],
  random: () => number = Math.random,
): DurakCard[] {
  const shuffled = [...deck];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[randomIndex]] = [
      shuffled[randomIndex],
      shuffled[index],
    ];
  }
  return shuffled;
}

export function findLowestTrumpCard(
  hands: readonly [readonly DurakCard[], readonly DurakCard[]],
  trumpSuit: DurakSuit,
): DurakCard | null {
  const trumps = [...hands[0], ...hands[1]]
    .filter((card) => card.suit === trumpSuit)
    .sort((left, right) => left.rank - right.rank);
  return trumps[0] ?? null;
}

export function findFirstAttacker(
  hands: readonly [readonly DurakCard[], readonly DurakCard[]],
  trumpSuit: DurakSuit,
): DurakSeat {
  const first = hands[0]
    .filter((card) => card.suit === trumpSuit)
    .sort((left, right) => left.rank - right.rank)[0];
  const second = hands[1]
    .filter((card) => card.suit === trumpSuit)
    .sort((left, right) => left.rank - right.rank)[0];

  if (!first) return 1;
  if (!second) return 0;
  return first.rank <= second.rank ? 0 : 1;
}

export function initializeDurakGame(
  random: () => number = Math.random,
): DurakGameState {
  const shuffled = shuffleDeck(createDeck(), random);
  const trumpCard = shuffled[shuffled.length - 1];
  const cardsForDeal = shuffled.slice(0, -1);

  const hands: [DurakCard[], DurakCard[]] = [[], []];
  for (let index = 0; index < 12; index += 1) {
    hands[index % 2].push(cardsForDeal[index]);
  }

  const deck = [...cardsForDeal.slice(12), trumpCard];
  const attackerSeat = findFirstAttacker(hands, trumpCard.suit);
  const defenderSeat: DurakSeat = attackerSeat === 0 ? 1 : 0;

  return {
    hands,
    deck,
    discardPile: [],
    trumpSuit: trumpCard.suit,
    trumpCard,
    table: [],
    attackerSeat,
    defenderSeat,
    battleLimit: Math.min(6, hands[defenderSeat].length),
    phase: "attacking",
    winnerSeat: null,
  };
}

export function getCardById(
  cards: readonly DurakCard[],
  cardIdToFind: string,
): DurakCard | undefined {
  return cards.find((card) => card.id === cardIdToFind);
}

function cardRanksOnTable(table: readonly DurakTablePair[]): Set<DurakRank> {
  const ranks = new Set<DurakRank>();
  for (const pair of table) {
    ranks.add(pair.attack.rank);
    if (pair.defense) ranks.add(pair.defense.rank);
  }
  return ranks;
}

export function isAttackAllowed(
  state: DurakGameState,
  seat: DurakSeat,
  cards: readonly DurakCard[],
): boolean {
  if (state.phase !== "attacking" || state.attackerSeat !== seat) return false;
  if (cards.length === 0) return false;

  const availableCount = state.hands[seat].length;
  if (availableCount === 0) return false;
  if (state.table.length + cards.length > state.battleLimit) return false;
  if (state.table.length + cards.length > 6) return false;

  const uniqueIds = new Set(cards.map((card) => card.id));
  if (uniqueIds.size !== cards.length) return false;

  for (const card of cards) {
    if (!getCardById(state.hands[seat], card.id)) return false;
  }

  if (state.table.length === 0) {
    const rank = cards[0].rank;
    return cards.every((card) => card.rank === rank);
  }

  const ranksOnTable = cardRanksOnTable(state.table);
  return cards.every((card) => ranksOnTable.has(card.rank));
}

export function applyAttack(
  state: DurakGameState,
  seat: DurakSeat,
  cards: readonly DurakCard[],
): DurakMoveResult {
  if (state.phase !== "attacking") {
    return failedMove(state, "INVALID_PHASE", "Атака сейчас недоступна.");
  }
  if (state.attackerSeat !== seat) {
    return failedMove(state, "NOT_YOUR_TURN", "Сейчас ходит другой атакующий.");
  }
  if (!isAttackAllowed(state, seat, cards)) {
    return failedMove(
      state,
      "ATTACK_NOT_ALLOWED",
      "Эти карты нельзя положить для атаки.",
    );
  }

  const cardIds = new Set(cards.map((card) => card.id));
  const hand = state.hands[seat].filter((card) => !cardIds.has(card.id));
  const table = [
    ...state.table,
    ...cards.map((card): DurakTablePair => ({ attack: card, defense: null })),
  ];

  const hands = [...state.hands] as [
    DurakCard[],
    DurakCard[],
  ];
  hands[seat] = hand;

  return {
    ok: true,
    state: {
      ...state,
      hands,
      table,
      phase: "attacking",
    },
  };
}

export function canDefendCard(
  state: DurakGameState,
  attackCard: DurakCard,
  defenseCard: DurakCard,
): boolean {
  if (defenseCard.suit === attackCard.suit) {
    return defenseCard.rank > attackCard.rank;
  }
  if (defenseCard.suit === state.trumpSuit) {
    return attackCard.suit !== state.trumpSuit;
  }
  return false;
}

export function isDefenseAllowed(
  state: DurakGameState,
  seat: DurakSeat,
  attackCardId: string,
  defenseCardId: string,
): boolean {
  if (state.phase !== "defending") return false;
  if (state.defenderSeat !== seat) return false;

  const attackPair = state.table.find(
    (pair) => pair.attack.id === attackCardId && pair.defense === null,
  );
  if (!attackPair) return false;

  const defenseCard = getCardById(state.hands[seat], defenseCardId);
  if (!defenseCard) return false;
  return canDefendCard(state, attackPair.attack, defenseCard);
}

export function applyDefense(
  state: DurakGameState,
  seat: DurakSeat,
  attackCardId: string,
  defenseCardId: string,
): DurakMoveResult {
  if (!isDefenseAllowed(state, seat, attackCardId, defenseCardId)) {
    return failedMove(
      state,
      "DEFENSE_NOT_ALLOWED",
      "Эту карту нельзя положить для отбивания.",
    );
  }

  const defenseCard = getCardById(state.hands[seat], defenseCardId);
  if (!defenseCard) {
    return failedMove(state, "CARD_NOT_FOUND", "Карта отсутствует в руке.");
  }

  const hands = [...state.hands] as [DurakCard[], DurakCard[]];
  hands[seat] = state.hands[seat].filter((card) => card.id !== defenseCardId);
  const table = state.table.map((pair) =>
    pair.attack.id === attackCardId ? { ...pair, defense: defenseCard } : pair,
  );

  return {
    ok: true,
    state: {
      ...state,
      hands,
      table,
    },
  };
}

export function finishThrowingIn(
  state: DurakGameState,
  seat: DurakSeat,
): DurakMoveResult {
  if (state.phase !== "attacking") {
    return failedMove(state, "INVALID_PHASE", "Подкидывание уже завершено.");
  }
  if (state.attackerSeat !== seat) {
    return failedMove(state, "NOT_YOUR_TURN", "Подкидывание завершает атакующий.");
  }
  if (state.table.length === 0) {
    return failedMove(state, "NOTHING_TO_DEFEND", "Сначала положите карту атаки.");
  }

  return {
    ok: true,
    state: {
      ...state,
      phase: "defending",
    },
  };
}

export function isThrowAllowed(
  state: DurakGameState,
  seat: DurakSeat,
  card: DurakCard,
): boolean {
  if (state.phase !== "attacking") return false;
  if (state.attackerSeat !== seat) return false;
  if (state.table.length === 0) return false;
  if (state.table.length >= state.battleLimit) return false;
  if (state.table.length >= 6) return false;
  if (!getCardById(state.hands[seat], card.id)) return false;

  const ranksOnTable = cardRanksOnTable(state.table);
  return ranksOnTable.has(card.rank);
}

export function applyThrowIn(
  state: DurakGameState,
  seat: DurakSeat,
  card: DurakCard,
): DurakMoveResult {
  if (!isThrowAllowed(state, seat, card)) {
    return failedMove(
      state,
      "THROW_NOT_ALLOWED",
      "Эту карту нельзя подкинуть в текущий кон.",
    );
  }

  const hands = [...state.hands] as [DurakCard[], DurakCard[]];
  hands[seat] = state.hands[seat].filter((handCard) => handCard.id !== card.id);

  return {
    ok: true,
    state: {
      ...state,
      hands,
      table: [
        ...state.table,
        { attack: card, defense: null },
      ],
    },
  };
}

export function takeCards(
  state: DurakGameState,
  seat: DurakSeat,
): DurakMoveResult {
  if (state.phase === "finished") {
    return failedMove(state, "INVALID_PHASE", "Партия уже завершена.");
  }
  if (state.defenderSeat !== seat) {
    return failedMove(state, "NOT_YOUR_TURN", "Картами забирает защищавшийся.");
  }
  if (state.table.length === 0) {
    return failedMove(state, "NOTHING_TO_DEFEND", "На столе нет карт.");
  }

  const takenCards = state.table.flatMap((pair) =>
    pair.defense ? [pair.attack, pair.defense] : [pair.attack],
  );
  const hands = [...state.hands] as [DurakCard[], DurakCard[]];
  hands[seat] = [...hands[seat], ...takenCards];

  let nextState: DurakGameState = {
    ...state,
    hands,
    table: [],
    discardPile: state.discardPile,
  };

  const drawOrder: readonly DurakSeat[] = [
    state.attackerSeat,
    state.defenderSeat,
  ];
  nextState = refillHands(nextState, drawOrder);

  const winnerSeat = determineWinner(nextState);
  if (winnerSeat !== null) {
    return {
      ok: true,
      state: {
        ...nextState,
        phase: "finished",
        winnerSeat,
      },
    };
  }

  return {
    ok: true,
    state: {
      ...nextState,
      attackerSeat: state.attackerSeat,
      defenderSeat: state.defenderSeat,
      battleLimit: Math.min(
        6,
        nextState.hands[state.defenderSeat].length,
      ),
      phase: "attacking",
    },
  };
}

export function finishSuccessfulDefense(
  state: DurakGameState,
): DurakMoveResult {
  if (state.phase !== "defending") {
    return failedMove(
      state,
      "FINISH_NOT_ALLOWED",
      "Подкидывание ещё не завершено.",
    );
  }
  if (state.table.length === 0) {
    return failedMove(state, "NOTHING_TO_DEFEND", "Нет отбиваемого кона.");
  }
  if (state.table.some((pair) => pair.defense === null)) {
    return failedMove(
      state,
      "UNDEFENDED_CARDS",
      "Все карты должны быть отбиты.",
    );
  }

  const discardedCards = state.table.flatMap((pair) =>
    pair.defense ? [pair.attack, pair.defense] : [pair.attack],
  );
  let nextState: DurakGameState = {
    ...state,
    discardPile: [...state.discardPile, ...discardedCards],
    table: [],
  };

  const drawOrder: readonly DurakSeat[] = [
    state.defenderSeat,
    state.attackerSeat,
  ];
  nextState = refillHands(nextState, drawOrder);

  const winnerSeat = determineWinner(nextState);
  if (winnerSeat !== null) {
    return {
      ok: true,
      state: {
        ...nextState,
        phase: "finished",
        winnerSeat,
      },
    };
  }

  return {
    ok: true,
    state: {
      ...nextState,
      attackerSeat: state.defenderSeat,
      defenderSeat: state.attackerSeat,
      battleLimit: Math.min(
        6,
        nextState.hands[state.attackerSeat].length,
      ),
      phase: "attacking",
    },
  };
}

export function refillHands(
  state: DurakGameState,
  drawOrder: readonly DurakSeat[],
): DurakGameState {
  let deck = [...state.deck];
  const hands = [...state.hands] as [DurakCard[], DurakCard[]];

  for (const seat of drawOrder) {
    while (hands[seat].length < 6 && deck.length > 0) {
      hands[seat].push(deck.shift() as DurakCard);
    }
  }

  return {
    ...state,
    hands,
    deck,
  };
}

export function determineWinner(state: DurakGameState): DurakSeat | null {
  if (state.deck.length !== 0 || state.table.length !== 0) return null;

  if (state.hands[0].length === 0 && state.hands[1].length > 0) return 0;
  if (state.hands[1].length === 0 && state.hands[0].length > 0) return 1;
  return null;
}

function failedMove(
  state: DurakGameState,
  code:
    | "NOT_YOUR_TURN"
    | "INVALID_PHASE"
    | "CARD_NOT_FOUND"
    | "ATTACK_NOT_ALLOWED"
    | "DEFENSE_NOT_ALLOWED"
    | "THROW_NOT_ALLOWED"
    | "BATTLE_LIMIT_REACHED"
    | "NOTHING_TO_DEFEND"
    | "UNDEFENDED_CARDS"
    | "FINISH_NOT_ALLOWED",
  message: string,
): DurakMoveResult {
  return {
    ok: false,
    state,
    code,
    message,
  };
}
