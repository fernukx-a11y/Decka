import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { promisify } from "node:util";

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Pool } from "pg";

import { closeDatabasePool } from "@/lib/db";
import {
  createDurakGame,
  getDurakGameState,
  performDurakMove,
  parseDurakStoreAction,
  DurakStoreError,
} from "@/lib/durak-store";
import { enqueuePlayer, joinRoom } from "@/lib/room-store";

const execFileAsync = promisify(execFile);

let container: StartedPostgreSqlContainer | null = null;
let pool: Pool | null = null;
let dockerAvailable = false;
let skipReason = "Docker is unavailable.";

async function isDockerAvailable() {
  try {
    await execFileAsync("docker", ["info"]);
    return true;
  } catch {
    return false;
  }
}

async function applyMigrationFile(fileName: string) {
  if (!pool) throw new Error("Test pool is not initialized.");
  const filePath = path.join(process.cwd(), "drizzle", fileName);
  const sql = await readFile(filePath, "utf8");
  for (const statement of sql.split("--> statement-breakpoint")) {
    const trimmed = statement.trim();
    if (trimmed) await pool.query(trimmed);
  }
}

async function resetDatabase() {
  if (!pool) throw new Error("Test pool is not initialized.");
  await pool.query(`
    TRUNCATE TABLE
      durak_moves,
      durak_hands,
      durak_games,
      match_participants,
      match_history,
      matchmaking_queue,
      room_players,
      rooms,
      users
    RESTART IDENTITY CASCADE
  `);
}

async function createTestUser(prefix: string) {
  if (!pool) throw new Error("Test pool is not initialized.");
  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (dev_key, first_name, last_name)
     VALUES ($1, $2, '')
     RETURNING id`,
    [`test-${prefix}-${Date.now()}-${Math.random()}`, prefix],
  );
  return result.rows[0].id;
}

async function createReadyRoom(game = "durak") {
  if (!pool) throw new Error("Test pool is not initialized.");
  const first = await createTestUser("first");
  const second = await createTestUser("second");
  const roomId = `T${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  await pool.query(
    `INSERT INTO rooms (id, game, mode, is_private, status, created_by)
     VALUES ($1, $2, '1v1', true, 'ready', $3)`,
    [roomId, game, first],
  );
  await pool.query(
    `INSERT INTO room_players (room_id, user_id, seat)
     VALUES ($1, $2, 0), ($1, $3, 1)`,
    [roomId, first, second],
  );
  return { roomId, first, second };
}

async function setDeterministicGame(
  roomId: string,
  options: {
    phase: "attacking" | "defending";
    attackerSeat: 0 | 1;
    defenderSeat: 0 | 1;
    firstHand: unknown[];
    secondHand: unknown[];
    table?: unknown[];
    deck?: unknown[];
  },
) {
  if (!pool) throw new Error("Test pool is not initialized.");
  const trump = { id: "hearts_6", suit: "hearts", rank: 6 };
  await pool.query(
    `UPDATE durak_games
     SET status = 'playing',
         phase = $2,
         attacker_seat = $3,
         defender_seat = $4,
         trump_suit = 'hearts',
         trump_card = $5::jsonb,
         deck_cards = $6::jsonb,
         table_cards = $7::jsonb,
         discard_cards = '[]'::jsonb,
         winner_user_id = NULL,
         winner_seat = NULL,
         version = 0,
         finished_at = NULL
     WHERE room_id = $1`,
    [
      roomId,
      options.phase,
      options.attackerSeat,
      options.defenderSeat,
      JSON.stringify(trump),
      JSON.stringify(options.deck ?? []),
      JSON.stringify(options.table ?? []),
    ],
  );
  const players = await pool.query<{ user_id: string; seat: number }>(
    `SELECT user_id::text AS user_id, seat
     FROM room_players
     WHERE room_id = $1
     ORDER BY seat`,
    [roomId],
  );
  await pool.query(
    `UPDATE durak_hands SET cards = $3::jsonb
     WHERE room_id = $1 AND seat = $2`,
    [roomId, 0, JSON.stringify(options.firstHand)],
  );
  await pool.query(
    `UPDATE durak_hands SET cards = $3::jsonb
     WHERE room_id = $1 AND seat = $2`,
    [roomId, 1, JSON.stringify(options.secondHand)],
  );
  assert.equal(players.rows.length, 2);
}

before(async () => {
  dockerAvailable = await isDockerAvailable();
  if (!dockerAvailable) {
    skipReason = "Docker daemon is unavailable.";
    return;
  }

  container = await new PostgreSqlContainer("postgres:16-alpine")
    .withDatabase("d3cka_test")
    .withUsername("d3cka_test")
    .withPassword("d3cka_test")
    .start();

  const testEnvironment = process.env as Record<string, string | undefined>;
  testEnvironment.NODE_ENV = "test";
  testEnvironment.TEST_DATABASE_URL = container.getConnectionUri();
  pool = new Pool({ connectionString: testEnvironment.TEST_DATABASE_URL });

  await applyMigrationFile("0000_military_emma_frost.sql");
  await applyMigrationFile("0001_aromatic_timeslip.sql");
  await applyMigrationFile("0002_worthless_maximus.sql");
});

beforeEach(async () => {
  if (dockerAvailable) await resetDatabase();
});

after(async () => {
  await closeDatabasePool();
  await pool?.end();
  await container?.stop();
});

test("creates an idempotent private Durak party", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();

  const first = await createDurakGame(room.roomId);
  const second = await createDurakGame(room.roomId);
  assert.equal(first.created, true);
  assert.equal(second.created, false);

  const firstState = await getDurakGameState(room.roomId, room.first);
  const secondState = await getDurakGameState(room.roomId, room.second);
  assert.equal(firstState.version, 0);
  assert.equal(firstState.ownCards.length, 6);
  assert.equal(secondState.ownCards.length, 6);
  assert.equal(firstState.opponentCardCount, 6);
  assert.equal(secondState.opponentCardCount, 6);
});

test("quick matchmaking creates and repeats a party without reset", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const first = await createTestUser("queue-first");
  const second = await createTestUser("queue-second");

  const queued = await enqueuePlayer({ game: "durak", playerId: first });
  assert.equal(queued.status, "queued");
  const matched = await enqueuePlayer({ game: "durak", playerId: second });
  assert.equal(matched.status, "matched");

  await createDurakGame(matched.roomId);
  await createDurakGame(matched.roomId);
  const state = await getDurakGameState(matched.roomId, first);
  assert.equal(state.status, "playing");
});

test("attack, throw and finish_throwing work in PostgreSQL", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakGame(room.roomId);
  const six = { id: "clubs_6", suit: "clubs", rank: 6 };
  await setDeterministicGame(room.roomId, {
    phase: "attacking",
    attackerSeat: 0,
    defenderSeat: 1,
    firstHand: [six, { id: "diamonds_6", suit: "diamonds", rank: 6 }],
    secondHand: [
      { id: "spades_9", suit: "spades", rank: 9 },
      { id: "hearts_10", suit: "hearts", rank: 10 },
    ],
  });

  const attacked = await performDurakMove(room.roomId, room.first, {
    action: "attack",
    version: 0,
    cardIds: [six.id],
  });
  assert.equal(attacked.version, 1);
  assert.equal(attacked.table.length, 1);

  const thrown = await performDurakMove(room.roomId, room.first, {
    action: "throw",
    version: 1,
    cardId: "diamonds_6",
  });
  assert.equal(thrown.version, 2);
  assert.equal(thrown.table.length, 2);

  const finished = await performDurakMove(room.roomId, room.first, {
    action: "finish_throwing",
    version: 2,
  });
  assert.equal(finished.version, 3);
  assert.equal(finished.phase, "defending");
});

test("defend and finish_defense work and advance the turn", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakGame(room.roomId);
  const attack = { id: "clubs_9", suit: "clubs", rank: 9 };
  const defense = { id: "clubs_10", suit: "clubs", rank: 10 };
  await setDeterministicGame(room.roomId, {
    phase: "defending",
    attackerSeat: 0,
    defenderSeat: 1,
    firstHand: [attack],
    secondHand: [defense],
    table: [{ attack, defense: null }],
    deck: [
      { id: "spades_12", suit: "spades", rank: 12 },
      { id: "diamonds_12", suit: "diamonds", rank: 12 },
    ],
  });

  const defended = await performDurakMove(room.roomId, room.second, {
    action: "defend",
    version: 0,
    attackCardId: attack.id,
    defenseCardId: defense.id,
  });
  assert.equal(defended.version, 1);
  assert.equal(defended.table[0].defense?.id, defense.id);

  const finished = await performDurakMove(room.roomId, room.second, {
    action: "finish_defense",
    version: 1,
  });
  assert.equal(finished.version, 2);
  assert.equal(finished.attackerSeat, 1);
  assert.equal(finished.defenderSeat, 0);
  assert.equal(finished.table.length, 0);
});

test("take works and preserves the attacker", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakGame(room.roomId);
  const attack = { id: "clubs_9", suit: "clubs", rank: 9 };
  await setDeterministicGame(room.roomId, {
    phase: "defending",
    attackerSeat: 0,
    defenderSeat: 1,
    firstHand: [attack],
    secondHand: [{ id: "spades_10", suit: "spades", rank: 10 }],
    table: [{ attack, defense: null }],
  });

  const taken = await performDurakMove(room.roomId, room.second, {
    action: "take",
    version: 0,
  });
  assert.equal(taken.version, 1);
  assert.equal(taken.attackerSeat, 0);
  assert.equal(taken.defenderSeat, 1);
  assert.equal(taken.table.length, 0);
});

test("stale and parallel moves cannot apply twice", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakGame(room.roomId);
  await setDeterministicGame(room.roomId, {
    phase: "attacking",
    attackerSeat: 0,
    defenderSeat: 1,
    firstHand: [{ id: "clubs_6", suit: "clubs", rank: 6 }],
    secondHand: [{ id: "spades_9", suit: "spades", rank: 9 }],
  });

  await assert.rejects(
    performDurakMove(room.roomId, room.first, {
      action: "take",
      version: 0,
    }),
    (error: unknown) =>
      error instanceof DurakStoreError &&
      error.code === "INVALID_MOVE",
  );

  await assert.rejects(
    performDurakMove(room.roomId, room.first, {
      action: "attack",
      version: 99,
      cardIds: ["clubs_6"],
    }),
    (error: unknown) =>
      error instanceof DurakStoreError &&
      error.code === "STALE_VERSION",
  );

  const results = await Promise.allSettled([
    performDurakMove(room.roomId, room.first, {
      action: "attack",
      version: 0,
      cardIds: ["clubs_6"],
    }),
    performDurakMove(room.roomId, room.first, {
      action: "attack",
      version: 0,
      cardIds: ["clubs_6"],
    }),
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
});

test("invalid move rolls back state, hands and move journal", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakGame(room.roomId);
  await setDeterministicGame(room.roomId, {
    phase: "attacking",
    attackerSeat: 0,
    defenderSeat: 1,
    firstHand: [{ id: "clubs_6", suit: "clubs", rank: 6 }],
    secondHand: [{ id: "spades_9", suit: "spades", rank: 9 }],
  });

  await assert.rejects(
    performDurakMove(room.roomId, room.first, {
      action: "attack",
      version: 0,
      cardIds: ["hearts_10"],
    }),
    (error: unknown) =>
      error instanceof DurakStoreError &&
      error.code === "INVALID_MOVE",
  );

  const state = await getDurakGameState(room.roomId, room.first);
  assert.equal(state.version, 0);
  assert.equal(state.table.length, 0);
  const moves = await pool?.query(
    "SELECT 1 FROM durak_moves WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(moves?.rowCount, 0);
});

test("one player cannot act as another and hidden cards stay hidden", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakGame(room.roomId);

  await assert.rejects(
    performDurakMove(room.roomId, room.second, {
      action: "take",
      version: 0,
    }),
    (error: unknown) =>
      error instanceof DurakStoreError &&
      error.code === "INVALID_MOVE",
  );

  const first = await getDurakGameState(room.roomId, room.first);
  const second = await getDurakGameState(room.roomId, room.second);
  assert.equal(first.ownCards.length, 6);
  assert.equal(second.ownCards.length, 6);
  assert.equal(first.opponentCardCount, 6);
  assert.equal(second.opponentCardCount, 6);
  assert.equal(first.deckCardCount, 24);
  assert.equal(second.deckCardCount, 24);
  assert.equal(JSON.stringify(first).includes("deckCards"), false);
});

test("strict API parser rejects extra fields and wrong types", () => {
  assert.equal(parseDurakStoreAction({
    action: "take",
    version: 0,
    userId: "attacker",
  }), null);
  assert.equal(parseDurakStoreAction({
    action: "defend",
    version: "0",
    attackCardId: "clubs_9",
    defenseCardId: "clubs_10",
  }), null);
});
