import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { promisify } from "node:util";

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Pool } from "pg";

import {
  getReadinessResponse,
  postReadinessResponse,
} from "@/app/api/rooms/[id]/readiness/route";
import { hasConfirmedReadinessParticipants } from "@/components/game-mode-menu";
import { closeDatabasePool } from "@/lib/db";
import {
  createDurakGame,
  getDurakGameState,
  performDurakMove,
  parseDurakStoreAction,
  DurakStoreError,
} from "@/lib/durak-store";
import {
  createRoom,
  enqueuePlayer,
  joinRoom,
  RoomJoinError,
} from "@/lib/room-store";
import {
  DurakReadinessError,
  cleanupExpiredDurakReadinesses,
  confirmDurakReady,
  createDurakReadiness,
  getDurakReadinessState,
} from "@/lib/durak-readiness-store";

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
      durak_readiness_players,
      durak_readiness,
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

async function createStartedTestGame(roomId: string) {
  if (!pool) throw new Error("Test pool is not initialized.");
  await createDurakReadiness(roomId);
  const players = await pool.query<{ user_id: string }>(
    `SELECT user_id::text AS user_id
     FROM room_players
     WHERE room_id = $1
     ORDER BY seat`,
    [roomId],
  );
  if (players.rows.length !== 2) {
    throw new Error("A test game requires exactly two room players.");
  }
  await confirmDurakReady(roomId, players.rows[0].user_id);
  await confirmDurakReady(roomId, players.rows[1].user_id);
}

async function assertPlayingGameBlocksMatchmaking(
  readinessStatus: "started" | "expired" | "cancelled",
  prefix: string,
) {
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);
  assert.equal(
    (await confirmDurakReady(room.roomId, room.first)).status,
    "waiting",
  );
  assert.equal(
    (await confirmDurakReady(room.roomId, room.second)).status,
    "started",
  );
  if (readinessStatus !== "started") {
    await pool?.query(
      `UPDATE durak_readiness
       SET status = $2, updated_at = NOW(), finished_at = NOW()
       WHERE room_id = $1`,
      [room.roomId, readinessStatus],
    );
    await pool?.query(
      `UPDATE durak_readiness_players
       SET ready = FALSE, ready_at = NULL
       WHERE room_id = $1 AND seat = 1`,
      [room.roomId],
    );
  }

  const waitingOpponent = await createTestUser(`${prefix}-opponent`);
  assert.equal(
    (await enqueuePlayer({ game: "durak", playerId: waitingOpponent })).status,
    "queued",
  );
  const result = await enqueuePlayer({ game: "durak", playerId: room.first });
  assert.equal(result.status, "cancelled");
  if (result.status === "cancelled") {
    assert.equal(result.roomId, room.roomId);
  }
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
  await applyMigrationFile("0003_reflective_luke_cage.sql");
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

  await createDurakReadiness(room.roomId);
  await pool?.query(
    `UPDATE durak_readiness_players
     SET ready = TRUE, ready_at = NOW()
     WHERE room_id = $1`,
    [room.roomId],
  );
  await pool?.query(
    `UPDATE durak_readiness
     SET status = 'started', updated_at = NOW(), finished_at = NOW()
     WHERE room_id = $1`,
    [room.roomId],
  );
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

test("game creation requires both readiness confirmations", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();

  await assert.rejects(
    createDurakGame(room.roomId),
    (error: unknown) =>
      error instanceof DurakStoreError &&
      error.code === "INVALID_STATE",
  );
  await createDurakReadiness(room.roomId);
  await confirmDurakReady(room.roomId, room.first);
  await assert.rejects(
    createDurakGame(room.roomId),
    (error: unknown) =>
      error instanceof DurakStoreError &&
      error.code === "INVALID_STATE",
  );
  await confirmDurakReady(room.roomId, room.second);

  const game = await pool?.query<{ count: number }>(
    "SELECT COUNT(*)::integer AS count FROM durak_games WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(game?.rows[0]?.count, 1);
});

test("readiness cannot be created for a room with an existing game", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await pool?.query(
    `INSERT INTO durak_games (room_id, status, phase)
     VALUES ($1, 'playing', 'attacking')`,
    [room.roomId],
  );

  await assert.rejects(
    createDurakReadiness(room.roomId),
    (error: unknown) =>
      error instanceof DurakReadinessError &&
      error.code === "INVALID_STATE",
  );
  const readiness = await pool?.query(
    "SELECT 1 FROM durak_readiness WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(readiness?.rowCount, 0);
});

test("quick matchmaking creates and repeats a party without reset", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const first = await createTestUser("queue-first");
  const second = await createTestUser("queue-second");

  const queued = await enqueuePlayer({ game: "durak", playerId: first });
  assert.equal(queued.status, "queued");
  const matched = await enqueuePlayer({ game: "durak", playerId: second });
  assert.equal(matched.status, "matched");

  await createStartedTestGame(matched.roomId);
  assert.equal((await createDurakGame(matched.roomId)).created, false);
  const state = await getDurakGameState(matched.roomId, first);
  assert.equal(state.status, "playing");
});

test("attack, throw and finish_throwing work in PostgreSQL", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createStartedTestGame(room.roomId);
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
  await createStartedTestGame(room.roomId);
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
  await createStartedTestGame(room.roomId);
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
  await createStartedTestGame(room.roomId);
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
  await createStartedTestGame(room.roomId);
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
  await createStartedTestGame(room.roomId);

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

test("both readiness confirmations start exactly one Durak party", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);

  const [first, second] = await Promise.all([
    confirmDurakReady(room.roomId, room.first),
    confirmDurakReady(room.roomId, room.second),
  ]);

  assert.equal(first.started || second.started, true);
  const firstState = await getDurakReadinessState(room.roomId, room.first);
  const secondState = await getDurakReadinessState(room.roomId, room.second);
  assert.equal(firstState.status, "started");
  assert.equal(secondState.status, "started");
  const game = await pool?.query(
    "SELECT room_id, version FROM durak_games WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(game?.rowCount, 1);
});

test("repeated readiness confirmation is idempotent", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);

  await confirmDurakReady(room.roomId, room.first);
  const repeated = await confirmDurakReady(room.roomId, room.first);
  assert.equal(repeated.players.filter((player) => player.ready).length, 1);

  await confirmDurakReady(room.roomId, room.second);
  const restored = await getDurakReadinessState(room.roomId, room.first);
  assert.equal(restored.started, true);
});

test("expired readiness with nobody ready returns both as left", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [room.roomId],
  );

  const first = await getDurakReadinessState(room.roomId, room.first);
  const second = await getDurakReadinessState(room.roomId, room.second);
  assert.equal(first.status, "expired");
  assert.equal(first.outcome, "left");
  assert.equal(second.outcome, "left");

  const game = await pool?.query(
    "SELECT 1 FROM durak_games WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(game?.rowCount, 0);
});

test("expired readiness with one ready keeps it searching", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);
  await confirmDurakReady(room.roomId, room.first);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [room.roomId],
  );

  const readyState = await getDurakReadinessState(room.roomId, room.first);
  const waitingState = await getDurakReadinessState(room.roomId, room.second);
  assert.equal(readyState.status, "expired");
  assert.equal(
    readyState.outcome === "searching" ||
      readyState.outcome === "matched",
    true,
  );
  assert.equal(waitingState.outcome, "left");

  const game = await pool?.query(
    "SELECT 1 FROM durak_games WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(game?.rowCount, 0);
});

test("stale matched queue history cannot restore an inactive old room", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const readinessRoom = await createReadyRoom();
  await createDurakReadiness(readinessRoom.roomId);
  await confirmDurakReady(readinessRoom.roomId, readinessRoom.first);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [readinessRoom.roomId],
  );

  const staleRoom = await createReadyRoom();
  await pool?.query(
    `UPDATE rooms
     SET created_at = NOW() - INTERVAL '61 seconds'
     WHERE id = $1`,
    [staleRoom.roomId],
  );
  await pool?.query(
    `UPDATE room_players
     SET joined_at = NOW() - INTERVAL '61 seconds'
     WHERE room_id = $1`,
    [staleRoom.roomId],
  );
  await pool?.query(
    `INSERT INTO matchmaking_queue (game, mode, user_id, status, room_id)
     VALUES ('durak', '1v1', $1, 'matched', $2)`,
    [readinessRoom.first, staleRoom.roomId],
  );

  const state = await getDurakReadinessState(
    readinessRoom.roomId,
    readinessRoom.first,
  );
  assert.equal(state.outcome, "searching");
  assert.equal(state.newRoomId, null);
});

test("expired readiness on a playing room blocks another match", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  await assertPlayingGameBlocksMatchmaking("expired", "expired-playing-room");
});

test("started readiness on a playing room blocks another match", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  await assertPlayingGameBlocksMatchmaking("started", "started-playing-room");
});

test(
  "legacy game predating expired readiness does not block a fresh match",
  async (t) => {
    if (!dockerAvailable) return t.skip(skipReason);
    const legacyRoom = await createReadyRoom();
    await createStartedTestGame(legacyRoom.roomId);
    await pool?.query(
      `UPDATE durak_games
       SET started_at = NOW() - INTERVAL '47 minutes',
           updated_at = NOW() - INTERVAL '46 minutes'
       WHERE room_id = $1`,
      [legacyRoom.roomId],
    );
    await pool?.query(
      `UPDATE durak_readiness
       SET status = 'expired',
           created_at = NOW() - INTERVAL '46 minutes',
           expires_at = NOW() - INTERVAL '45 minutes 30 seconds',
           updated_at = NOW(),
           finished_at = NOW()
       WHERE room_id = $1`,
      [legacyRoom.roomId],
    );
    await pool?.query(
      `UPDATE durak_readiness_players
       SET ready = (seat = 0),
           ready_at = CASE WHEN seat = 0
             THEN NOW() - INTERVAL '46 minutes'
             ELSE NULL
           END
       WHERE room_id = $1`,
      [legacyRoom.roomId],
    );
    const reuseAttempt = await createDurakReadiness(legacyRoom.roomId);
    assert.equal(reuseAttempt.created, false);
    const oldReadiness = await pool?.query<{ created_at: Date }>(
      "SELECT created_at FROM durak_readiness WHERE room_id = $1",
      [legacyRoom.roomId],
    );
    const oldCreatedAt = oldReadiness?.rows[0]?.created_at;
    if (!oldCreatedAt) throw new Error("Legacy readiness row was not created.");

    const firstSearch = await enqueuePlayer({
      game: "durak",
      playerId: legacyRoom.first,
    });
    const secondSearch = await enqueuePlayer({
      game: "durak",
      playerId: legacyRoom.second,
    });
    assert.equal(firstSearch.status, "queued");
    assert.equal(secondSearch.status, "matched");
    assert.notEqual(secondSearch.roomId, legacyRoom.roomId);
    if (!secondSearch.roomId) return;

    const createdReadiness = await createDurakReadiness(secondSearch.roomId);
    assert.equal(createdReadiness.created, true);
    const newReadiness = await pool?.query<{
      status: string;
      created_at: Date;
      expires_at: Date;
    }>(
      "SELECT status, created_at, expires_at FROM durak_readiness WHERE room_id = $1",
      [secondSearch.roomId],
    );
    const newReadinessRow = newReadiness?.rows[0];
    if (!newReadinessRow) throw new Error("New readiness row was not created.");
    assert.equal(newReadinessRow.status, "waiting");
    assert.equal(
      newReadinessRow.expires_at.getTime() -
        newReadinessRow.created_at.getTime(),
      30_000,
    );
    assert.ok(newReadinessRow.created_at > oldCreatedAt);

    await assert.rejects(
      getDurakGameState(legacyRoom.roomId, legacyRoom.first),
      (error: unknown) =>
        error instanceof DurakStoreError &&
        error.code === "GAME_NOT_FOUND",
    );
    const preservedReadiness = await pool?.query<{ created_at: Date }>(
      "SELECT created_at FROM durak_readiness WHERE room_id = $1",
      [legacyRoom.roomId],
    );
    assert.equal(
      preservedReadiness?.rows[0]?.created_at.getTime(),
      oldCreatedAt.getTime(),
    );
  },
);

test(
  "readiness timeout does not rematch a player while their game is still playing",
  async (t) => {
    if (!dockerAvailable) return t.skip(skipReason);
    const room = await createReadyRoom();
    await createStartedTestGame(room.roomId);
    await pool?.query(
      `UPDATE durak_readiness
       SET status = 'expired',
           created_at = NOW() - INTERVAL '31 seconds',
           expires_at = NOW() - INTERVAL '1 second',
           updated_at = NOW(),
           finished_at = NOW()
       WHERE room_id = $1`,
      [room.roomId],
    );
    await pool?.query(
      `UPDATE durak_readiness_players
       SET ready = FALSE, ready_at = NULL
       WHERE room_id = $1 AND seat = 1`,
      [room.roomId],
    );

    const opponent = await createTestUser("playing-timeout-opponent");
    assert.equal(
      (await enqueuePlayer({ game: "durak", playerId: opponent })).status,
      "queued",
    );

    const state = await getDurakReadinessState(room.roomId, room.first);
    assert.equal(state.status, "expired");
    assert.equal(state.outcome, "searching");
    assert.equal(state.newRoomId, null);
    const matchedEntries = await pool?.query<{ count: number }>(
      `SELECT COUNT(*)::integer AS count
       FROM matchmaking_queue
       WHERE user_id = $1 AND status = 'matched'`,
      [room.first],
    );
    assert.equal(matchedEntries?.rows[0]?.count, 0);
  },
);

test("expired readiness cannot be activated after timeout", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [room.roomId],
  );

  await getDurakReadinessState(room.roomId, room.first);
  const afterTimeout = await confirmDurakReady(room.roomId, room.second);
  assert.equal(afterTimeout.status, "expired");

  const game = await pool?.query(
    "SELECT 1 FROM durak_games WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(game?.rowCount, 0);
});

test("readiness API rejects outsiders before creating or changing readiness", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  const outsider = await createTestUser("readiness-outsider");

  const getResponse = await getReadinessResponse(outsider, room.roomId);
  const postResponse = await postReadinessResponse(outsider, room.roomId);
  assert.equal(getResponse.status, 403);
  assert.equal(postResponse.status, 403);

  const readiness = await pool?.query(
    "SELECT 1 FROM durak_readiness WHERE room_id = $1",
    [room.roomId],
  );
  assert.equal(readiness?.rowCount, 0);
});

test("nonparticipant cannot read started or expired readiness through confirm API", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const startedRoom = await createReadyRoom();
  await createDurakReadiness(startedRoom.roomId);
  await confirmDurakReady(startedRoom.roomId, startedRoom.first);
  await confirmDurakReady(startedRoom.roomId, startedRoom.second);

  const outsider = await createTestUser("ended-readiness-outsider");
  const startedResponse = await postReadinessResponse(
    outsider,
    startedRoom.roomId,
  );
  assert.equal(startedResponse.status, 403);
  assert.equal(
    (await startedResponse.text()).includes(startedRoom.first),
    false,
  );

  const expiredRoom = await createReadyRoom();
  await createDurakReadiness(expiredRoom.roomId);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [expiredRoom.roomId],
  );
  await getDurakReadinessState(expiredRoom.roomId, expiredRoom.first);
  const expiredResponse = await postReadinessResponse(
    outsider,
    expiredRoom.roomId,
  );
  assert.equal(expiredResponse.status, 403);
  assert.equal(
    (await expiredResponse.text()).includes(expiredRoom.first),
    false,
  );
});

test("private room creates readiness only after the second player joins", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const first = await createTestUser("private-first");
  const second = await createTestUser("private-second");
  const roomId = `P${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  await pool?.query(
    `INSERT INTO rooms (id, game, mode, is_private, status, created_by)
     VALUES ($1, 'durak', '1v1', true, 'waiting', $2)`,
    [roomId, first],
  );
  await pool?.query(
    `INSERT INTO room_players (room_id, user_id, seat)
     VALUES ($1, $2, 0)`,
    [roomId, first],
  );
  await pool?.query(
    `UPDATE rooms
     SET created_at = NOW() - INTERVAL '61 seconds'
     WHERE id = $1`,
    [roomId],
  );
  await pool?.query(
    `UPDATE room_players
     SET joined_at = NOW() - INTERVAL '61 seconds'
     WHERE room_id = $1`,
    [roomId],
  );

  const beforeJoin = await pool?.query(
    "SELECT 1 FROM durak_readiness WHERE room_id = $1",
    [roomId],
  );
  assert.equal(beforeJoin?.rowCount, 0);

  await joinRoom(roomId, second);
  await createDurakReadiness(roomId);

  const afterJoin = await getDurakReadinessState(roomId, first);
  assert.equal(afterJoin.status, "waiting");
  assert.equal(afterJoin.players.length, 2);
});

test("ready player gets a new room and a fresh readiness timer", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const oldRoom = await createReadyRoom();
  await createDurakReadiness(oldRoom.roomId);
  await confirmDurakReady(oldRoom.roomId, oldRoom.first);

  const third = await createTestUser("new-opponent");
  await enqueuePlayer({ game: "durak", playerId: third });

  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [oldRoom.roomId],
  );

  const readyState = await getDurakReadinessState(oldRoom.roomId, oldRoom.first);
  assert.equal(
    readyState.outcome === "matched" ||
      readyState.outcome === "searching",
    true,
  );

  if (readyState.newRoomId) {
    const newReady = await getDurakReadinessState(
      readyState.newRoomId,
      oldRoom.first,
    );
    assert.equal(newReady.status, "waiting");
    assert.equal(newReady.remainingSeconds > 0, true);
    assert.equal(newReady.players.length, 2);
  }
});

test("refresh preserves a ready player's readiness", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);
  await confirmDurakReady(room.roomId, room.first);

  const restored = await getDurakReadinessState(room.roomId, room.first);
  assert.equal(restored.status, "waiting");
  assert.equal(
    restored.players.find((player) => player.userId === room.first)?.ready,
    true,
  );
});

test("temporary heartbeat loss does not immediately cancel readiness", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);
  await pool?.query(
    `UPDATE durak_readiness_players
     SET last_seen_at = NOW() - INTERVAL '2 minutes'
     WHERE room_id = $1`,
    [room.roomId],
  );

  await cleanupExpiredDurakReadinesses();
  const state = await getDurakReadinessState(room.roomId, room.first);
  assert.equal(state.status, "waiting");
  assert.equal(state.outcome, "waiting");
});

test("long stale heartbeat is cleaned by the server sweep", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();
  await createDurakReadiness(room.roomId);
  await pool?.query(
    `UPDATE durak_readiness_players
     SET last_seen_at = NOW() - INTERVAL '11 minutes'
     WHERE room_id = $1`,
    [room.roomId],
  );

  await cleanupExpiredDurakReadinesses();
  const state = await getDurakReadinessState(room.roomId, room.first);
  assert.equal(state.status, "expired");
});

test("player in an active ready room cannot be matched twice", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const activeRoom = await createReadyRoom();
  await createDurakReadiness(activeRoom.roomId);
  const third = await createTestUser("duplicate-candidate");

  const thirdQueue = await enqueuePlayer({
    game: "durak",
    playerId: third,
  });
  assert.equal(thirdQueue.status, "queued");

  const candidateQueue = await enqueuePlayer({
    game: "durak",
    playerId: activeRoom.first,
  });
  assert.equal(
    candidateQueue.status === "cancelled",
    true,
  );

  const activeRoomCount = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM room_players rp
     INNER JOIN rooms r ON r.id = rp.room_id
     WHERE rp.user_id = $1
       AND r.status = 'ready'`,
    [activeRoom.first],
  );
  assert.equal(activeRoomCount?.rows[0]?.count, 1);
});

test("player in active ready room is rejected before queue insertion", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const activeRoom = await createReadyRoom();
  await createDurakReadiness(activeRoom.roomId);

  const result = await enqueuePlayer({
    game: "durak",
    playerId: activeRoom.first,
  });
  assert.equal(result.status, "cancelled");
  assert.equal(result.status === "cancelled" && result.roomId, activeRoom.roomId);

  const queueCount = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM matchmaking_queue
     WHERE user_id = $1
       AND game = 'durak'
       AND status = 'queued'`,
    [activeRoom.first],
  );
  assert.equal(queueCount?.rows[0]?.count, 0);
});

test("full room is restored while readiness creation is pending", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const room = await createReadyRoom();

  const result = await enqueuePlayer({
    game: "durak",
    playerId: room.first,
  });

  assert.deepEqual(result, {
    status: "cancelled",
    queueId: null,
    roomId: room.roomId,
  });

  const queueCount = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM matchmaking_queue
     WHERE user_id = $1
       AND game = 'durak'
       AND status = 'queued'`,
    [room.first],
  );
  assert.equal(queueCount?.rows[0]?.count, 0);

  await createDurakReadiness(room.roomId);
  const readiness = await getDurakReadinessState(room.roomId, room.first);
  assert.equal(readiness.status, "waiting");
  assert.deepEqual(
    readiness.players.map((player) => player.userId).sort(),
    [room.first, room.second].sort(),
  );
});

test("old transition room without readiness does not block a new match", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const staleRoom = await createReadyRoom();
  await pool?.query(
    "UPDATE rooms SET created_at = NOW() - INTERVAL '61 seconds' WHERE id = $1",
    [staleRoom.roomId],
  );
  await pool?.query(
    "UPDATE room_players SET joined_at = NOW() - INTERVAL '61 seconds' WHERE room_id = $1",
    [staleRoom.roomId],
  );
  const staleRecovery = await getReadinessResponse(
    staleRoom.first,
    staleRoom.roomId,
  );
  assert.equal(staleRecovery.status, 409);
  const oldReadiness = await pool?.query(
    "SELECT 1 FROM durak_readiness WHERE room_id = $1",
    [staleRoom.roomId],
  );
  assert.equal(oldReadiness?.rowCount, 0);

  const opponent = await createTestUser("old-transition-opponent");

  const queued = await enqueuePlayer({
    game: "durak",
    playerId: opponent,
  });
  assert.equal(queued.status, "queued");
  const matched = await enqueuePlayer({
    game: "durak",
    playerId: staleRoom.first,
  });

  assert.equal(matched.status, "matched");
  if (matched.status !== "matched") return;
  assert.notEqual(matched.roomId, staleRoom.roomId);
  const newPlayers = await pool?.query<{ user_id: string }>(
    `SELECT user_id::text AS user_id
     FROM room_players
     WHERE room_id = $1
     ORDER BY seat`,
    [matched.roomId],
  );
  assert.deepEqual(
    newPlayers?.rows.map((player) => player.user_id).sort(),
    [opponent, staleRoom.first].sort(),
  );
});

test("queue and private-room creation are mutually exclusive", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const player = await createTestUser("activity-exclusive");
  const queued = await enqueuePlayer({ game: "durak", playerId: player });
  assert.equal(queued.status, "queued");

  await assert.rejects(
    createRoom({ game: "durak", private: true, playerId: player }),
    (error: unknown) =>
      error instanceof RoomJoinError && error.statusCode === 409,
  );

  const room = await createRoom({
    game: "durak",
    private: true,
    playerId: await createTestUser("room-owner"),
  });
  await assert.rejects(
    joinRoom(room.id, player),
    (error: unknown) =>
      error instanceof RoomJoinError && error.statusCode === 409,
  );
});

test("a fresh private room still blocks matchmaking", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const player = await createTestUser("fresh-private-room");
  await createRoom({ game: "durak", private: true, playerId: player });

  const result = await enqueuePlayer({ game: "durak", playerId: player });

  assert.deepEqual(result, { status: "cancelled", queueId: null });
});

test("an old private room with two participants is not treated as stale", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const owner = await createTestUser("old-full-private-owner");
  const room = await createRoom({
    game: "durak",
    private: true,
    playerId: owner,
  });
  const secondPlayer = await createTestUser("old-full-private-second");
  await pool?.query(
    `INSERT INTO room_players (room_id, user_id, seat)
     VALUES ($1, $2, 1)`,
    [room.id, secondPlayer],
  );
  await pool?.query(
    `UPDATE rooms
     SET created_at = NOW() - INTERVAL '61 seconds'
     WHERE id = $1`,
    [room.id],
  );

  const result = await enqueuePlayer({ game: "durak", playerId: owner });

  assert.deepEqual(result, { status: "cancelled", queueId: null });
});

test(
  "stale private room does not block matching and remains joinable afterward",
  async (t) => {
    if (!dockerAvailable) return t.skip(skipReason);
    const owner = await createTestUser("stale-private-owner");
    const oldRoom = await createRoom({
      game: "durak",
      private: true,
      playerId: owner,
    });
    await pool?.query(
      `UPDATE rooms
       SET created_at = NOW() - INTERVAL '61 seconds'
       WHERE id = $1`,
      [oldRoom.id],
    );
    const opponent = await createTestUser("stale-private-opponent");
    const queued = await enqueuePlayer({ game: "durak", playerId: opponent });
    assert.equal(queued.status, "queued");

    const matched = await enqueuePlayer({ game: "durak", playerId: owner });
    assert.equal(matched.status, "matched");
    if (matched.status !== "matched") return;
    assert.notEqual(matched.roomId, oldRoom.id);

    await createDurakReadiness(matched.roomId);
    const invitedFriend = await createTestUser("stale-private-friend");
    await assert.rejects(
      joinRoom(oldRoom.id, invitedFriend),
      (error: unknown) =>
        error instanceof RoomJoinError && error.statusCode === 409,
    );

    await pool?.query(
      `UPDATE durak_readiness
       SET status = 'expired',
           created_at = NOW() - INTERVAL '31 seconds',
           expires_at = NOW() - INTERVAL '1 second',
           updated_at = NOW(),
           finished_at = NOW()
       WHERE room_id = $1`,
      [matched.roomId],
    );
    const restoredInvite = await joinRoom(oldRoom.id, invitedFriend);
    assert.equal(restoredInvite.status, "ready");
    assert.deepEqual(
      restoredInvite.playerIds.sort(),
      [owner, invitedFriend].sort(),
    );
  },
);

test(
  "a stale private-room owner remains eligible as a matchmaking candidate",
  async (t) => {
    if (!dockerAvailable) return t.skip(skipReason);
    const owner = await createTestUser("stale-candidate-owner");
    const oldRoom = await createRoom({
      game: "durak",
      private: true,
      playerId: owner,
    });
    await pool?.query(
      `UPDATE rooms
       SET created_at = NOW() - INTERVAL '61 seconds'
       WHERE id = $1`,
      [oldRoom.id],
    );

    const queued = await enqueuePlayer({ game: "durak", playerId: owner });
    assert.equal(queued.status, "queued");
    const opponent = await createTestUser("stale-candidate-opponent");
    const matched = await enqueuePlayer({ game: "durak", playerId: opponent });

    assert.equal(matched.status, "matched");
    if (matched.status !== "matched") return;
    assert.notEqual(matched.roomId, oldRoom.id);
    const players = await pool?.query<{ user_id: string }>(
      `SELECT user_id::text AS user_id
       FROM room_players
       WHERE room_id = $1
       ORDER BY seat`,
      [matched.roomId],
    );
    assert.deepEqual(
      players?.rows.map((player) => player.user_id).sort(),
      [owner, opponent].sort(),
    );
  },
);

test(
  "readiness timeout rematches a ready owner despite an old private room",
  async (t) => {
    if (!dockerAvailable) return t.skip(skipReason);
    const owner = await createTestUser("timeout-private-owner");
    const stalePrivateRoom = await createRoom({
      game: "durak",
      private: true,
      playerId: owner,
    });
    await pool?.query(
      `UPDATE rooms
       SET created_at = NOW() - INTERVAL '61 seconds'
       WHERE id = $1`,
      [stalePrivateRoom.id],
    );

    const oldOpponent = await createTestUser("timeout-private-old-opponent");
    const readinessRoomId =
      `R${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    await pool?.query(
      `INSERT INTO rooms (id, game, mode, is_private, status, created_by)
       VALUES ($1, 'durak', '1v1', true, 'ready', $2)`,
      [readinessRoomId, owner],
    );
    await pool?.query(
      `INSERT INTO room_players (room_id, user_id, seat)
       VALUES ($1, $2, 0), ($1, $3, 1)`,
      [readinessRoomId, owner, oldOpponent],
    );
    await createDurakReadiness(readinessRoomId);
    assert.equal(
      (await confirmDurakReady(readinessRoomId, owner)).status,
      "waiting",
    );
    await pool?.query(
      `UPDATE durak_readiness
       SET created_at = NOW() - INTERVAL '31 seconds',
           expires_at = NOW() - INTERVAL '1 second'
       WHERE room_id = $1`,
      [readinessRoomId],
    );

    const newOpponent = await createTestUser("timeout-private-new-opponent");
    assert.equal(
      (await enqueuePlayer({ game: "durak", playerId: newOpponent })).status,
      "queued",
    );
    const state = await getDurakReadinessState(readinessRoomId, owner);
    assert.equal(state.status, "expired");
    assert.equal(state.outcome, "matched");
    assert.ok(state.newRoomId);
    if (!state.newRoomId) return;
    assert.notEqual(state.newRoomId, stalePrivateRoom.id);

    const newRoomPlayers = await pool?.query<{ user_id: string }>(
      `SELECT user_id::text AS user_id
       FROM room_players
       WHERE room_id = $1`,
      [state.newRoomId],
    );
    assert.deepEqual(
      newRoomPlayers?.rows.map((player) => player.user_id).sort(),
      [owner, newOpponent].sort(),
    );
  },
);

test(
  "playing game with cancelled readiness cannot start another match",
  async (t) => {
    if (!dockerAvailable) return t.skip(skipReason);
    await assertPlayingGameBlocksMatchmaking(
      "cancelled",
      "playing-cancelled-readiness",
    );
  },
);

test(
  "parallel stale-room join and matchmaking resolve to one active state",
  async (t) => {
    if (!dockerAvailable) return t.skip(skipReason);
    const owner = await createTestUser("parallel-stale-owner");
    const room = await createRoom({
      game: "durak",
      private: true,
      playerId: owner,
    });
    await pool?.query(
      `UPDATE rooms
       SET created_at = NOW() - INTERVAL '61 seconds'
       WHERE id = $1`,
      [room.id],
    );
    const invitee = await createTestUser("parallel-stale-invitee");
    const [searchResult, joinResult] = await Promise.allSettled([
      enqueuePlayer({ game: "durak", playerId: owner }),
      joinRoom(room.id, invitee),
    ]);

    assert.equal(searchResult.status, "fulfilled");
    if (searchResult.status !== "fulfilled") return;
    const roomState = await pool?.query<{
      status: string;
      player_count: number;
    }>(
      `SELECT r.status, COUNT(rp.user_id)::integer AS player_count
       FROM rooms r
       LEFT JOIN room_players rp ON rp.room_id = r.id
       WHERE r.id = $1
       GROUP BY r.id`,
      [room.id],
    );
    const queueState = await pool?.query<{ count: number }>(
      `SELECT COUNT(*)::integer AS count
       FROM matchmaking_queue
       WHERE user_id = $1 AND status = 'queued' AND expires_at > NOW()`,
      [owner],
    );

    if (joinResult.status === "fulfilled") {
      assert.equal(joinResult.value.status, "ready");
      assert.equal(roomState?.rows[0]?.player_count, 2);
      assert.equal(searchResult.value.status, "cancelled");
      assert.equal(queueState?.rows[0]?.count, 0);
    } else {
      assert.ok(joinResult.reason instanceof RoomJoinError);
      assert.equal(joinResult.reason.statusCode, 409);
      assert.equal(roomState?.rows[0]?.status, "waiting");
      assert.equal(roomState?.rows[0]?.player_count, 1);
      assert.equal(searchResult.value.status, "queued");
      assert.equal(queueState?.rows[0]?.count, 1);
    }
  },
);

test("parallel private-room and matchmaking requests cannot both activate", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const player = await createTestUser("parallel-room-activity");
  const [queueResult, roomResult] = await Promise.allSettled([
    enqueuePlayer({ game: "durak", playerId: player }),
    createRoom({ game: "durak", private: true, playerId: player }),
  ]);

  const queued = queueResult.status === "fulfilled" &&
    queueResult.value.status === "queued";
  const roomCreated = roomResult.status === "fulfilled";
  assert.notEqual(queued, roomCreated);

  const queueRows = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM matchmaking_queue
     WHERE user_id = $1 AND status = 'queued' AND expires_at > NOW()`,
    [player],
  );
  const roomRows = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM room_players rp
     INNER JOIN rooms r ON r.id = rp.room_id
     WHERE rp.user_id = $1 AND r.status = 'waiting'`,
    [player],
  );
  assert.equal(
    Number(queueRows?.rows[0]?.count ?? 0) +
      Number(roomRows?.rows[0]?.count ?? 0),
    1,
  );
});

test("parallel private-room creation for one user creates at most one room", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const player = await createTestUser("parallel-private-room");
  const results = await Promise.allSettled([
    createRoom({ game: "durak", private: true, playerId: player }),
    createRoom({ game: "durak", private: true, playerId: player }),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(
    results.filter(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof RoomJoinError &&
        result.reason.statusCode === 409,
    ).length,
    1,
  );
  const roomCount = await pool?.query(
    `SELECT COUNT(DISTINCT rp.room_id)::integer AS count
     FROM room_players rp
     INNER JOIN rooms r ON r.id = rp.room_id
     WHERE rp.user_id = $1 AND r.status = 'waiting'`,
    [player],
  );
  assert.equal(roomCount?.rows[0]?.count, 1);
});

test("concurrent readiness timeout cleanup and matchmaking create one fresh room", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const oldRoom = await createReadyRoom();
  await createDurakReadiness(oldRoom.roomId);
  await confirmDurakReady(oldRoom.roomId, oldRoom.first);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [oldRoom.roomId],
  );
  const opponent = await createTestUser("timeout-race-opponent");

  const [cleaned, queuedOrMatched] = await Promise.all([
    cleanupExpiredDurakReadinesses(),
    enqueuePlayer({ game: "durak", playerId: opponent }),
  ]);
  assert.equal(cleaned, 1);
  assert.ok(
    queuedOrMatched.status === "queued" ||
      queuedOrMatched.status === "matched",
  );
  if (queuedOrMatched.status === "matched") {
    await createDurakReadiness(queuedOrMatched.roomId);
  }
  await cleanupExpiredDurakReadinesses();

  const rooms = await pool?.query<{ room_id: string; count: number }>(
    `SELECT rp.room_id, COUNT(*)::integer AS count
     FROM room_players rp
     WHERE rp.user_id IN ($1, $2)
       AND rp.room_id <> $3
     GROUP BY rp.room_id`,
    [oldRoom.first, opponent, oldRoom.roomId],
  );
  const matchingRooms = rooms?.rows.filter((row) => row.count === 2) ?? [];
  assert.equal(matchingRooms.length, 1);
  const readiness = await pool?.query(
    `SELECT 1 FROM durak_readiness WHERE room_id = $1`,
    [matchingRooms[0].room_id],
  );
  assert.equal(readiness?.rowCount, 1);
});

test("incomplete active readiness is expired and search remains idempotent", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const staleRoom = await createReadyRoom();
  await createDurakReadiness(staleRoom.roomId);
  await pool?.query(
    "DELETE FROM room_players WHERE room_id = $1 AND user_id = $2",
    [staleRoom.roomId, staleRoom.second],
  );

  const firstSearch = await enqueuePlayer({
    game: "durak",
    playerId: staleRoom.first,
  });
  const repeatedSearch = await enqueuePlayer({
    game: "durak",
    playerId: staleRoom.first,
  });

  assert.equal(firstSearch.status, "queued");
  assert.equal(repeatedSearch.status, "queued");
  if (firstSearch.status === "queued" && repeatedSearch.status === "queued") {
    assert.equal(repeatedSearch.queueId, firstSearch.queueId);
  }

  const readiness = await pool?.query<{ status: string }>(
    "SELECT status FROM durak_readiness WHERE room_id = $1",
    [staleRoom.roomId],
  );
  assert.equal(readiness?.rows[0]?.status, "expired");

  const queueCount = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM matchmaking_queue
     WHERE user_id = $1
       AND game = 'durak'
       AND status = 'queued'`,
    [staleRoom.first],
  );
  assert.equal(queueCount?.rows[0]?.count, 1);
});

test("readiness with mismatched user seats is not restored", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const staleRoom = await createReadyRoom();
  await createDurakReadiness(staleRoom.roomId);
  await pool?.query(
    "DELETE FROM durak_readiness_players WHERE room_id = $1",
    [staleRoom.roomId],
  );
  await pool?.query(
    `INSERT INTO durak_readiness_players
       (room_id, user_id, seat, ready, ready_at, last_seen_at)
     VALUES
       ($1, $2, 1, false, NULL, NOW()),
       ($1, $3, 0, false, NULL, NOW())`,
    [staleRoom.roomId, staleRoom.first, staleRoom.second],
  );

  const result = await enqueuePlayer({
    game: "durak",
    playerId: staleRoom.first,
  });

  assert.equal(result.status, "queued");
  const readiness = await pool?.query<{ status: string }>(
    "SELECT status FROM durak_readiness WHERE room_id = $1",
    [staleRoom.roomId],
  );
  assert.equal(readiness?.rows[0]?.status, "expired");
});

test("playing room with one participant still blocks another match", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const staleRoom = await createReadyRoom();
  await createStartedTestGame(staleRoom.roomId);
  await pool?.query(
    "DELETE FROM room_players WHERE room_id = $1 AND user_id = $2",
    [staleRoom.roomId, staleRoom.second],
  );

  const result = await enqueuePlayer({
    game: "durak",
    playerId: staleRoom.first,
  });

  assert.equal(result.status, "cancelled");
  if (result.status === "cancelled") {
    assert.equal(result.roomId, staleRoom.roomId);
  }
});

test("expired readiness does not return the cancelled null queue response", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const staleRoom = await createReadyRoom();
  await createDurakReadiness(staleRoom.roomId);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [staleRoom.roomId],
  );
  await cleanupExpiredDurakReadinesses();

  const result = await enqueuePlayer({
    game: "durak",
    playerId: staleRoom.first,
  });

  const responseBody = JSON.stringify(result);
  assert.equal(result.status, "queued");
  assert.equal(typeof result.queueId, "string");
  assert.notEqual(responseBody, '{"status":"cancelled","queueId":null}');

  const queueCount = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM matchmaking_queue
     WHERE user_id = $1
       AND game = 'durak'
       AND status = 'queued'`,
    [staleRoom.first],
  );
  assert.equal(queueCount?.rows[0]?.count, 1);
});

test("parallel requests from one player create one queue entry", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const player = await createTestUser("parallel-player");

  const results = await Promise.all([
    enqueuePlayer({ game: "durak", playerId: player }),
    enqueuePlayer({ game: "durak", playerId: player }),
  ]);
  assert.equal(results.every((result) => result.status === "queued"), true);
  assert.equal(results[0].status === "queued" && results[1].status === "queued", true);

  const queueCount = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM matchmaking_queue
     WHERE user_id = $1
       AND status = 'queued'`,
    [player],
  );
  assert.equal(queueCount?.rows[0]?.count, 1);
});

test("ready player timeout returns to queue and can be matched again", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const oldRoom = await createReadyRoom();
  await createDurakReadiness(oldRoom.roomId);
  await confirmDurakReady(oldRoom.roomId, oldRoom.first);
  await pool?.query(
    `UPDATE durak_readiness
     SET created_at = NOW() - INTERVAL '31 seconds',
         expires_at = NOW() - INTERVAL '1 second'
     WHERE room_id = $1`,
    [oldRoom.roomId],
  );

  await cleanupExpiredDurakReadinesses();
  const state = await getDurakReadinessState(oldRoom.roomId, oldRoom.first);
  assert.equal(
    state.outcome === "searching" ||
      state.outcome === "matched",
    true,
  );

  const newOpponent = await createTestUser("timeout-new-opponent");
  const matched = await enqueuePlayer({
    game: "durak",
    playerId: newOpponent,
  });
  assert.equal(matched.status, "matched");
  if (matched.status === "matched") {
    await createDurakReadiness(matched.roomId);
  }

  const returnedPlayerQueue = await pool?.query<{ status: string; room_id: string }>(
    `SELECT status, room_id
     FROM matchmaking_queue
     WHERE user_id = $1
       AND game = 'durak'
       AND status = 'matched'`,
    [oldRoom.first],
  );
  assert.equal(returnedPlayerQueue?.rows.length, 1);
  assert.equal(returnedPlayerQueue?.rows[0]?.room_id, matched.roomId);

  const newReadiness = await pool?.query<{ status: string }>(
    `SELECT status
     FROM durak_readiness
     WHERE room_id = $1`,
    [matched.roomId],
  );
  assert.equal(newReadiness?.rows[0]?.status, "waiting");
});

test("parallel matchmaking does not create multiple rooms for one player", async (t) => {
  if (!dockerAvailable) return t.skip(skipReason);
  const first = await createTestUser("parallel-first");
  const second = await createTestUser("parallel-second");

  const results = await Promise.all([
    enqueuePlayer({ game: "durak", playerId: first }),
    enqueuePlayer({ game: "durak", playerId: second }),
  ]);
  const matched = results.filter((result) => result.status === "matched");
  assert.equal(matched.length, 1);
  const match = matched[0];
  assert.ok(match && match.status === "matched");

  await createDurakReadiness(match.roomId);

  const players = await pool?.query<{
    user_id: string;
    seat: number;
    readiness_user_id: string | null;
    readiness_seat: number | null;
  }>(
    `SELECT rp.user_id::text AS user_id, rp.seat,
            drp.user_id::text AS readiness_user_id, drp.seat AS readiness_seat
     FROM room_players rp
     LEFT JOIN durak_readiness_players drp
       ON drp.room_id = rp.room_id
      AND drp.user_id = rp.user_id
      AND drp.seat = rp.seat
     WHERE rp.room_id = $1
     ORDER BY rp.seat`,
    [match.roomId],
  );
  assert.equal(players?.rows.length, 2);
  assert.deepEqual(
    players?.rows.map((player) => player.user_id).sort(),
    [first, second].sort(),
  );
  assert.deepEqual(
    players?.rows.map((player) => player.seat).sort(),
    [0, 1],
  );
  assert.equal(
    players?.rows.every(
      (player) =>
        player.user_id === player.readiness_user_id &&
        player.seat === player.readiness_seat,
    ),
    true,
  );

  const matchedQueueCount = await pool?.query(
    `SELECT COUNT(*)::integer AS count
     FROM matchmaking_queue
     WHERE user_id = ANY($1::uuid[])
       AND status = 'matched'`,
    [[first, second]],
  );
  assert.equal(matchedQueueCount?.rows[0]?.count, 2);

  for (const userId of [first, second]) {
    const response = await getReadinessResponse(userId, match.roomId);
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.equal(
      hasConfirmedReadinessParticipants(state, match.roomId),
      true,
    );
    assert.deepEqual(
      state.players.map((player: { userId: string }) => player.userId).sort(),
      [first, second].sort(),
    );
  }
});
