export type DurakSuit = "spades" | "clubs" | "diamonds" | "hearts";

export type DurakRank =
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14;

export type DurakSeat = 0 | 1;

export type DurakCard = {
  id: string;
  suit: DurakSuit;
  rank: DurakRank;
};

export type DurakTablePair = {
  attack: DurakCard;
  defense: DurakCard | null;
};

export type DurakPhase = "attacking" | "defending" | "finished";

export type DurakGameState = {
  hands: readonly [readonly DurakCard[], readonly DurakCard[]];
  deck: readonly DurakCard[];
  discardPile: readonly DurakCard[];
  trumpSuit: DurakSuit;
  trumpCard: DurakCard;
  table: readonly DurakTablePair[];
  attackerSeat: DurakSeat;
  defenderSeat: DurakSeat;
  battleLimit: number;
  phase: DurakPhase;
  winnerSeat: DurakSeat | null;
};

export type DurakMoveErrorCode =
  | "NOT_YOUR_TURN"
  | "INVALID_PHASE"
  | "CARD_NOT_FOUND"
  | "ATTACK_NOT_ALLOWED"
  | "DEFENSE_NOT_ALLOWED"
  | "THROW_NOT_ALLOWED"
  | "BATTLE_LIMIT_REACHED"
  | "NOTHING_TO_DEFEND"
  | "UNDEFENDED_CARDS"
  | "FINISH_NOT_ALLOWED";

export type DurakMoveResult =
  | {
      ok: true;
      state: DurakGameState;
    }
  | {
      ok: false;
      state: DurakGameState;
      code: DurakMoveErrorCode;
      message: string;
    };
