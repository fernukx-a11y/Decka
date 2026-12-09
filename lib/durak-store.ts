import { randomBytes } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";

import { inTransaction } from "@/lib/db";
import { STALE_LEGACY_DURAK_GAME_PREDICATE } from "@/lib/durak-game-lifecycle";
import {
  applyAttack,
  applyDefense,
  applyThrowIn,
  finishSuccessfulDefense,
  finishThrowingIn,
  initializeDurakGame,
  takeCards,
  getCardById,
} from "@/lib/durak-engine";
import type {
  DurakCard,
  DurakGameState,
  DurakMoveResult,
  DurakRank,
  DurakSeat,
  DurakSuit,
  DurakTablePair,
} from "@/lib/durak-types";

type RoomPlayerRow = QueryResultRow & {
  user_id: string;
  seat: number;
};

type DurakGameRow = QueryResultRow & {
  room_id: string;
  status: "waiting" | "playing" | "finished";
  phase: "waiting" | "attacking" | "defending" | "finished";
  attacker_seat: number | null;
  defender_seat: number | null;
  trump_suit: DurakSuit | null;
  trump_card: unknown;
  deck_cards: unknown;
  table_cards: unknown;
  discard_cards: unknown;
  winner_user_id: string | null;
  winner_seat: number | null;
  version: number;
  started_at: Date;
  updated_at: Date;
  finished_at: Date | null;
};

type DurakHandRow = QueryResultRow & {
  room_id: string;
  user_id: string;
  seat: number;
  cards: unknown;
};

export type DurakStoreAction =
  | {
      action: "attack";
      version: number;
      cardIds: string[];
    }
  | {
      action: "defend";
      version: number;
      attackCardId: string;
      defenseCardId: string;
    }
  | {
      action: "throw";
      version: number;
      cardId: string;
    }
  | {
      action: "take";
      version: number;
    }
  | {
      action: "finish_throwing";
      version: number;
    }
  | {
      action: "finish_defense";
      version: number;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return isRecord(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
): boolean {
  const keys = Object.keys(value);
  return (
    keys.length === allowedKeys.length &&
    keys.every((key) => allowedKeys.includes(key))
  );
}

function isCardId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(spades|clubs|diamonds|hearts)_(6|7|8|9|10|11|12|13|14)$/.test(
      value,
    )
  );
}

export function parseDurakStoreAction(
  body: unknown,
): DurakStoreAction | null {
  if (!isPlainObject(body) || typeof body.action !== "string") return null;
  if (
    typeof body.version !== "number" ||
    !Number.isInteger(body.version) ||
    body.version < 0
  ) {
    return null;
  }

  if (body.action === "attack") {
    if (
      !hasExactKeys(body, ["action", "version", "cardIds"]) ||
      !Array.isArray(body.cardIds) ||
      body.cardIds.length === 0 ||
      body.cardIds.length > 6 ||
      body.cardIds.some((cardId) => !isCardId(cardId))
    ) {
      return null;
    }
    if (new Set(body.cardIds).size !== body.cardIds.length) return null;
    return {
      action: "attack",
      version: body.version,
      cardIds: body.cardIds,
    };
  }

  if (body.action === "defend") {
    if (
      !hasExactKeys(body, [
        "action",
        "version",
        "attackCardId",
        "defenseCardId",
      ]) ||
      !isCardId(body.attackCardId) ||
      !isCardId(body.defenseCardId)
    ) {
      return null;
    }
    return {
      action: "defend",
      version: body.version,
      attackCardId: body.attackCardId,
      defenseCardId: body.defenseCardId,
    };
  }

  if (body.action === "throw") {
    if (
      !hasExactKeys(body, ["action", "version", "cardId"]) ||
      !isCardId(body.cardId)
    ) {
      return null;
    }
    return {
      action: "throw",
      version: body.version,
      cardId: body.cardId,
    };
  }

  if (
    body.action === "take" &&
    hasExactKeys(body, ["action", "version"])
  ) {
    return { action: "take", version: body.version };
  }

  if (
    body.action === "finish_throwing" &&
    hasExactKeys(body, ["action", "version"])
  ) {
    return { action: "finish_throwing", version: body.version };
  }

  if (
    body.action === "finish_defense" &&
    hasExactKeys(body, ["action", "version"])
  ) {
    return { action: "finish_defense", version: body.version };
  }

  return null;
}

export type DurakPublicState = {
  roomId: string;
  status: "waiting" | "playing" | "finished";
  phase: "waiting" | "attacking" | "defending" | "finished";
  attackerSeat: DurakSeat | null;
  defenderSeat: DurakSeat | null;
  trumpSuit: DurakSuit | null;
  trumpCard: DurakCard | null;
  ownCards: DurakCard[];
  opponentCardCount: number;
  deckCardCount: number;
  discardCardCount: number;
  table: DurakTablePair[];
  battleLimit: number;
  version: number;
  winnerSeat: DurakSeat | null;
  winnerUserId: string | null;
  players: Array<{
    userId: string;
    seat: DurakSeat;
  }>;
};

export class DurakStoreError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "ROOM_NOT_FOUND"
      | "ROOM_NOT_READY"
      | "NOT_PARTICIPANT"
      | "GAME_NOT_FOUND"
      | "STALE_VERSION"
      | "INVALID_MOVE"
      | "INVALID_STATE",
  ) {
    super(message);
    this.name = "DurakStoreError";
  }
}

function secureRandom(): number {
  return randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function isSuit(value: unknown): value is DurakSuit {
  return (
    value === "spades" ||
    value === "clubs" ||
    value === "diamonds" ||
    value === "hearts"
  );
}

function isRank(value: unknown): value is DurakRank {
  return (
    typeof value === "number" &&
    [6, 7, 8, 9, 10, 11, 12, 13, 14].includes(value)
  );
}

function parseCard(value: unknown): DurakCard | null {
  if (!isRecord(value) || !isSuit(value.suit) || !isRank(value.rank)) {
    return null;
  }
  if (typeof value.id !== "string") return null;
  return {
    id: value.id,
    suit: value.suit,
    rank: value.rank,
  };
}

function parseCardArray(value: unknown): DurakCard[] {
  const parsed = parseJsonValue(value);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => parseCard(item))
    .filter((item): item is DurakCard => item !== null);
}

function parseTable(value: unknown): DurakTablePair[] {
  const parsed = parseJsonValue(value);
  if (!Array.isArray(parsed)) return [];

  const table: DurakTablePair[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) continue;
    const attack = parseCard(item.attack);
    if (!attack) continue;
    const defense = item.defense === null ? null : parseCard(item.defense);
    if (item.defense !== null && defense === null) continue;
    table.push({ attack, defense });
  }
  return table;
}

function toSeat(value: number | null): DurakSeat | null {
  return value === 0 || value === 1 ? value : null;
}

async function getRoomPlayersWithClient(
  client: PoolClient,
  roomId: string,
): Promise<RoomPlayerRow[]> {
  const { rows } = await client.query<RoomPlayerRow>(
    `SELECT user_id::text AS user_id, seat
     FROM room_players
     WHERE room_id = $1
     ORDER BY seat
     FOR KEY SHARE`,
    [roomId],
  );
  return rows;
}

async function getRoomPlayerSeatWithClient(
  client: PoolClient,
  roomId: string,
  userId: string,
): Promise<DurakSeat | null> {
  const { rows } = await client.query<{ seat: number }>(
    `SELECT seat
     FROM room_players
     WHERE room_id = $1 AND user_id = $2
     LIMIT 1
     FOR KEY SHARE`,
    [roomId, userId],
  );
  if (rows[0]?.seat !== 0 && rows[0]?.seat !== 1) return null;
  return rows[0].seat;
}

function validateRoomPlayers(players: readonly RoomPlayerRow[]) {
  if (
    players.length !== 2 ||
    players.some((player) => player.seat !== 0 && player.seat !== 1)
  ) {
    throw new DurakStoreError(
      "Для партии Дурака комната должна содержать игроков на местах 0 и 1.",
      "INVALID_STATE",
    );
  }

  const seats = new Set(players.map((player) => player.seat));
  if (!seats.has(0) || !seats.has(1)) {
    throw new DurakStoreError(
      "Для партии Дурака оба места должны быть заняты.",
      "INVALID_STATE",
    );
  }
}

async function loadGameWithClient(
  client: PoolClient,
  roomId: string,
): Promise<DurakGameRow | null> {
  await client.query(
    `SELECT room_id
     FROM durak_readiness
     WHERE room_id = $1
     FOR SHARE`,
    [roomId],
  );
  const { rows } = await client.query<DurakGameRow>(
    `SELECT
       dg.room_id, dg.status, dg.phase, dg.attacker_seat, dg.defender_seat,
       dg.trump_suit, dg.trump_card, dg.deck_cards, dg.table_cards, dg.discard_cards,
       dg.winner_user_id, dg.winner_seat, dg.version,
       dg.started_at, dg.updated_at, dg.finished_at
     FROM durak_games dg
     WHERE dg.room_id = $1
       AND NOT ${STALE_LEGACY_DURAK_GAME_PREDICATE}
     LIMIT 1
     FOR UPDATE OF dg`,
    [roomId],
  );
  return rows[0] ?? null;
}

async function loadHandsWithClient(
  client: PoolClient,
  roomId: string,
): Promise<DurakHandRow[]> {
  const { rows } = await client.query<DurakHandRow>(
    `SELECT room_id, user_id::text AS user_id, seat, cards
     FROM durak_hands
     WHERE room_id = $1
     ORDER BY seat
     FOR KEY SHARE`,
    [roomId],
  );
  return rows;
}

function rebuildGameState(
  game: DurakGameRow,
  hands: readonly DurakHandRow[],
): DurakGameState {
  if (hands.length !== 2) {
    throw new DurakStoreError(
      "Состояние рук партии неполное.",
      "INVALID_STATE",
    );
  }

  const handBySeat = new Map<DurakSeat, DurakHandRow>();
  for (const hand of hands) {
    if (hand.seat !== 0 && hand.seat !== 1) {
      throw new DurakStoreError(
        "Состояние содержит недопустимое место игрока.",
        "INVALID_STATE",
      );
    }
    if (handBySeat.has(hand.seat)) {
      throw new DurakStoreError(
        "Состояние содержит дублирующее место игрока.",
        "INVALID_STATE",
      );
    }
    handBySeat.set(hand.seat, hand);
  }

  const hand0 = parseCardArray(handBySeat.get(0)?.cards);
  const hand1 = parseCardArray(handBySeat.get(1)?.cards);
  const attackerSeat = toSeat(game.attacker_seat);
  const defenderSeat = toSeat(game.defender_seat);
  const trumpCard = parseCard(game.trump_card);

  if (
    !isSuit(game.trump_suit) ||
    !trumpCard ||
    attackerSeat === null ||
    defenderSeat === null ||
    game.phase === "waiting"
  ) {
    throw new DurakStoreError(
      "Состояние партии содержит недопустимые игровые поля.",
      "INVALID_STATE",
    );
  }

  const table = parseTable(game.table_cards);
  const defenderHand = defenderSeat === 0 ? hand0 : hand1;
  return {
    hands: [hand0, hand1],
    deck: parseCardArray(game.deck_cards),
    discardPile: parseCardArray(game.discard_cards),
    trumpSuit: game.trump_suit,
    trumpCard,
    table,
    attackerSeat,
    defenderSeat,
    battleLimit: Math.min(6, defenderHand.length),
    phase: game.phase,
    winnerSeat: toSeat(game.winner_seat),
  };
}

export function buildDurakPublicState(input: {
  roomId: string;
  gameStatus: "waiting" | "playing" | "finished";
  gamePhase: "waiting" | "attacking" | "defending" | "finished";
  state: DurakGameState;
  viewerSeat: DurakSeat;
  version: number;
  winnerUserId: string | null;
  playerIds: readonly [string, string];
}): DurakPublicState {
  const opponentSeat: DurakSeat = input.viewerSeat === 0 ? 1 : 0;
  return {
    roomId: input.roomId,
    status: input.gameStatus,
    phase: input.gamePhase,
    attackerSeat: input.state.attackerSeat,
    defenderSeat: input.state.defenderSeat,
    trumpSuit: input.state.trumpSuit,
    trumpCard: input.state.trumpCard,
    ownCards: [...input.state.hands[input.viewerSeat]],
    opponentCardCount: input.state.hands[opponentSeat].length,
    deckCardCount: input.state.deck.length,
    discardCardCount: input.state.discardPile.length,
    table: input.state.table.map((pair) => ({
      attack: pair.attack,
      defense: pair.defense,
    })),
    battleLimit: input.state.battleLimit,
    version: input.version,
    winnerSeat: input.state.winnerSeat,
    winnerUserId: input.winnerUserId,
    players: [
      { userId: input.playerIds[0], seat: 0 },
      { userId: input.playerIds[1], seat: 1 },
    ],
  };
}

export async function createDurakGame(
  roomId: string,
): Promise<{ created: boolean }> {
  return inTransaction(async (client) => {
    return createDurakGameWithClient(client, roomId);
  });
}

export async function createDurakGameWithClient(
  client: PoolClient,
  roomId: string,
): Promise<{ created: boolean }> {
  const roomResult = await client.query<{
      game: string;
      status: "waiting" | "ready";
    }>(
      `SELECT game, status
       FROM rooms
       WHERE id = $1
       LIMIT 1
       FOR UPDATE`,
      [roomId],
    );
  if (!roomResult.rows[0]) {
    throw new DurakStoreError("Комната не найдена.", "ROOM_NOT_FOUND");
  }
  if (roomResult.rows[0].game !== "durak") {
    throw new DurakStoreError(
      "Комната не относится к игре Дурак.",
      "INVALID_STATE",
    );
  }
  if (roomResult.rows[0].status !== "ready") {
    throw new DurakStoreError(
      "Комната ещё не готова к началу партии.",
      "ROOM_NOT_READY",
    );
  }

  const players = await getRoomPlayersWithClient(client, roomId);
  validateRoomPlayers(players);

  const readiness = await client.query<{ status: string }>(
    `SELECT status
     FROM durak_readiness
     WHERE room_id = $1
     LIMIT 1
     FOR UPDATE`,
    [roomId],
  );
  if (readiness.rows[0]?.status !== "started") {
    throw new DurakStoreError(
      "Both players must confirm readiness before the game starts.",
      "INVALID_STATE",
    );
  }

  const readyPlayers = await client.query<{ ready_count: number }>(
    `SELECT COUNT(*)::integer AS ready_count
     FROM room_players rp
     INNER JOIN durak_readiness_players drp
       ON drp.room_id = rp.room_id
      AND drp.user_id = rp.user_id
      AND drp.seat = rp.seat
     WHERE rp.room_id = $1
       AND drp.ready IS TRUE
       AND drp.ready_at IS NOT NULL`,
    [roomId],
  );
  if (readyPlayers.rows[0]?.ready_count !== 2) {
    throw new DurakStoreError(
      "Both room participants must confirm readiness before the game starts.",
      "INVALID_STATE",
    );
  }

  const existing = await client.query<{ room_id: string }>(
    "SELECT room_id FROM durak_games WHERE room_id = $1 LIMIT 1",
    [roomId],
  );
  if (existing.rows[0]) return { created: false };

  const initialized = initializeDurakGame(secureRandom);
  const newVersion = 0;
  const winnerSeat = initialized.winnerSeat;
  const winnerUserId =
    winnerSeat === null
      ? null
      : players.find((player) => player.seat === winnerSeat)?.user_id ?? null;

  const inserted = await client.query<{ room_id: string }>(
      `INSERT INTO durak_games (
         room_id, status, phase, attacker_seat, defender_seat,
         trump_suit, trump_card, deck_cards, table_cards, discard_cards,
         winner_user_id, winner_seat, version, started_at, updated_at, finished_at
       )
       VALUES (
         $1, 'playing', $2, $3, $4, $5,
         $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb,
         $10, $11, $12, NOW(), NOW(), NULL
       )
       ON CONFLICT (room_id) DO NOTHING
       RETURNING room_id`,
      [
        roomId,
        initialized.phase,
        initialized.attackerSeat,
        initialized.defenderSeat,
        initialized.trumpSuit,
        JSON.stringify(initialized.trumpCard),
        JSON.stringify(initialized.deck),
        JSON.stringify(initialized.table),
        JSON.stringify(initialized.discardPile),
        winnerUserId,
        winnerSeat,
        newVersion,
      ],
  );
  if (!inserted.rows[0]) return { created: false };

  for (const player of players) {
    await client.query(
      `INSERT INTO durak_hands (room_id, user_id, seat, cards)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (room_id, user_id) DO UPDATE
         SET seat = EXCLUDED.seat, cards = EXCLUDED.cards`,
      [
        roomId,
        player.user_id,
        player.seat,
        JSON.stringify(initialized.hands[player.seat as DurakSeat]),
      ],
    );
  }

  return { created: true };
}

export async function getDurakGameState(
  roomId: string,
  userId: string,
): Promise<DurakPublicState> {
  return inTransaction(async (client) => {
    const game = await loadGameWithClient(client, roomId);
    if (!game) {
      throw new DurakStoreError("Партия не найдена.", "GAME_NOT_FOUND");
    }

    const viewerSeat = await getRoomPlayerSeatWithClient(
      client,
      roomId,
      userId,
    );
    if (viewerSeat === null) {
      throw new DurakStoreError(
        "Пользователь не участвует в этой комнате.",
        "NOT_PARTICIPANT",
      );
    }

    const players = await getRoomPlayersWithClient(client, roomId);
    validateRoomPlayers(players);
    const playerIds: [string, string] = [
      players.find((player) => player.seat === 0)?.user_id ?? "",
      players.find((player) => player.seat === 1)?.user_id ?? "",
    ];

    const hands = await loadHandsWithClient(client, roomId);
    for (const hand of hands) {
      const player = players.find((player) => player.seat === hand.seat);
      if (!player || player.user_id !== hand.user_id) {
        throw new DurakStoreError(
          "Место руки не соответствует месту пользователя.",
          "INVALID_STATE",
        );
      }
    }

    const state = rebuildGameState(game, hands);
    return buildDurakPublicState({
      roomId,
      gameStatus: game.status,
      gamePhase: game.phase,
      state,
      viewerSeat,
      version: game.version,
      winnerUserId: game.winner_user_id,
      playerIds,
    });
  });
}

function resolveEngineMove(
  state: DurakGameState,
  seat: DurakSeat,
  action: DurakStoreAction,
): DurakMoveResult {
  if (action.action === "attack") {
    const cards: DurakCard[] = [];
    for (const cardId of action.cardIds) {
      const card = getCardById(state.hands[seat], cardId);
      if (!card) {
        return {
          ok: false,
          state,
          code: "CARD_NOT_FOUND",
          message: "Карта отсутствует в руке.",
        };
      }
      cards.push(card);
    }
    return applyAttack(state, seat, cards);
  }

  if (action.action === "defend") {
    return applyDefense(
      state,
      seat,
      action.attackCardId,
      action.defenseCardId,
    );
  }

  if (action.action === "throw") {
    const card = getCardById(state.hands[seat], action.cardId);
    if (!card) {
      return {
        ok: false,
        state,
        code: "CARD_NOT_FOUND",
        message: "Карта отсутствует в руке.",
      };
    }
    return applyThrowIn(state, seat, card);
  }

  if (action.action === "take") {
    return takeCards(state, seat);
  }

  if (action.action === "finish_throwing") {
    return finishThrowingIn(state, seat);
  }

  if (seat !== state.defenderSeat) {
    return {
      ok: false,
      state,
      code: "NOT_YOUR_TURN",
      message: "Завершить отбивание может только защищавшийся.",
    };
  }

  return finishSuccessfulDefense(state);
}

function validateActionVersion(action: DurakStoreAction) {
  if (!Number.isInteger(action.version) || action.version < 0) {
    throw new DurakStoreError(
      "Недопустимый номер версии состояния.",
      "STALE_VERSION",
    );
  }
}

export async function performDurakMove(
  roomId: string,
  userId: string,
  action: DurakStoreAction,
): Promise<DurakPublicState> {
  validateActionVersion(action);

  return inTransaction(async (client) => {
    const roomResult = await client.query<{ id: string }>(
      `SELECT id
       FROM rooms
       WHERE id = $1
       LIMIT 1
       FOR UPDATE`,
      [roomId],
    );
    if (!roomResult.rows[0]) {
      throw new DurakStoreError("Комната не найдена.", "ROOM_NOT_FOUND");
    }

    const seat = await getRoomPlayerSeatWithClient(client, roomId, userId);
    if (seat === null) {
      throw new DurakStoreError(
        "Пользователь не участвует в этой комнате.",
        "NOT_PARTICIPANT",
      );
    }

    const game = await loadGameWithClient(client, roomId);
    if (!game) {
      throw new DurakStoreError("Партия не найдена.", "GAME_NOT_FOUND");
    }
    if (game.status === "finished") {
      throw new DurakStoreError(
        "Партия уже завершена.",
        "INVALID_MOVE",
      );
    }
    if (game.status !== "playing") {
      throw new DurakStoreError(
        "Партия не находится в игровой фазе.",
        "INVALID_MOVE",
      );
    }
    if (action.version !== game.version) {
      throw new DurakStoreError(
        "Состояние партии устарело.",
        "STALE_VERSION",
      );
    }

    const hands = await loadHandsWithClient(client, roomId);
    const players = await getRoomPlayersWithClient(client, roomId);
    validateRoomPlayers(players);
    for (const hand of hands) {
      const player = players.find((player) => player.seat === hand.seat);
      if (!player || player.user_id !== hand.user_id) {
        throw new DurakStoreError(
          "Место руки не соответствует месту пользователя.",
          "INVALID_STATE",
        );
      }
    }

    const state = rebuildGameState(game, hands);
    const result = resolveEngineMove(state, seat, action);
    if (!result.ok) {
      throw new DurakStoreError(
        "Недопустимый игровой ход.",
        "INVALID_MOVE",
      );
    }

    const nextState = result.state;
    const newVersion = game.version + 1;
    const winnerUserId =
      nextState.winnerSeat === null
        ? null
        : players.find((player) => player.seat === nextState.winnerSeat)?.user_id
          ?? null;

    await client.query(
      `UPDATE durak_games
       SET status = $2,
           phase = $3,
           attacker_seat = $4,
           defender_seat = $5,
           trump_suit = $6,
           trump_card = $7::jsonb,
           deck_cards = $8::jsonb,
           table_cards = $9::jsonb,
           discard_cards = $10::jsonb,
           winner_user_id = $11,
           winner_seat = $12,
           version = $13,
           updated_at = NOW(),
           finished_at = CASE WHEN $2 = 'finished' THEN NOW() ELSE NULL END
       WHERE room_id = $1`,
      [
        roomId,
        nextState.phase === "finished" ? "finished" : "playing",
        nextState.phase,
        nextState.attackerSeat,
        nextState.defenderSeat,
        nextState.trumpSuit,
        JSON.stringify(nextState.trumpCard),
        JSON.stringify(nextState.deck),
        JSON.stringify(nextState.table),
        JSON.stringify(nextState.discardPile),
        winnerUserId,
        nextState.winnerSeat,
        newVersion,
      ],
    );

    for (const player of players) {
      await client.query(
        `INSERT INTO durak_hands (room_id, user_id, seat, cards)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (room_id, user_id) DO UPDATE
         SET seat = EXCLUDED.seat, cards = EXCLUDED.cards`,
        [
          roomId,
          player.user_id,
          player.seat,
          JSON.stringify(nextState.hands[player.seat as DurakSeat]),
        ],
      );
    }

    const sequenceResult = await client.query<{ sequence: number }>(
      `SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
       FROM durak_moves
       WHERE room_id = $1`,
      [roomId],
    );
    const sequence = Number(sequenceResult.rows[0]?.sequence || 1);
    const actionData = getActionData(action);

    await client.query(
      `INSERT INTO durak_moves (
         room_id, sequence, user_id, action, action_data, version, created_at
       )
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())`,
      [
        roomId,
        sequence,
        userId,
        action.action,
        JSON.stringify(actionData),
        newVersion,
      ],
    );

    const playerIds: [string, string] = [
      players.find((player) => player.seat === 0)?.user_id ?? "",
      players.find((player) => player.seat === 1)?.user_id ?? "",
    ];
    return buildDurakPublicState({
      roomId,
      gameStatus: nextState.phase === "finished" ? "finished" : "playing",
      gamePhase: nextState.phase,
      state: nextState,
      viewerSeat: seat,
      version: newVersion,
      winnerUserId,
      playerIds,
    });
  });
}

function getActionData(action: DurakStoreAction): Record<string, unknown> {
  if (action.action === "attack") {
    return { cardIds: action.cardIds };
  }
  if (action.action === "defend") {
    return {
      attackCardId: action.attackCardId,
      defenseCardId: action.defenseCardId,
    };
  }
  if (action.action === "throw") {
    return { cardId: action.cardId };
  }
  return {};
}
