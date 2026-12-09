import type { PoolClient, QueryResultRow } from "pg";

import { inTransactionWithRetry } from "@/lib/db";
import {
  createDurakGameWithClient,
} from "@/lib/durak-store";
import {
  expireIncompleteDurakReadinessWithClient,
  findActiveDurakRoomWithClient,
  findOtherActiveRoomWithClient,
  insertRoomWithClient,
  lockDurakActivityWithClient,
  newRoomCode,
} from "@/lib/room-store";

export type DurakReadinessStatus =
  | "waiting"
  | "started"
  | "expired"
  | "cancelled";

export type DurakReadinessOutcome =
  | "waiting"
  | "started"
  | "left"
  | "searching"
  | "matched";

export type DurakReadinessPublicState = {
  roomId: string;
  status: DurakReadinessStatus;
  expiresAt: string | null;
  remainingSeconds: number;
  started: boolean;
  outcome: DurakReadinessOutcome;
  newRoomId: string | null;
  players: Array<{
    userId: string;
    seat: 0 | 1;
    ready: boolean;
    lastSeenAt: string;
  }>;
};

export class DurakReadinessError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "ROOM_NOT_FOUND"
      | "ROOM_NOT_READY"
      | "NOT_PARTICIPANT"
      | "READINESS_NOT_FOUND"
      | "READINESS_EXPIRED"
      | "INVALID_STATE",
  ) {
    super(message);
    this.name = "DurakReadinessError";
  }
}

type ReadinessRow = QueryResultRow & {
  room_id: string;
  status: DurakReadinessStatus;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
  finished_at: Date | null;
};

type ReadinessPlayerRow = QueryResultRow & {
  room_id: string;
  user_id: string;
  seat: number;
  ready: boolean;
  ready_at: Date | null;
  last_seen_at: Date;
};

type RoomPlayerRow = QueryResultRow & {
  user_id: string;
  seat: number;
};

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

async function lockReadinessWithClient(
  client: PoolClient,
  roomId: string,
): Promise<ReadinessRow | null> {
  const { rows } = await client.query<ReadinessRow>(
    `SELECT room_id, status, expires_at, created_at, updated_at, finished_at
     FROM durak_readiness
     WHERE room_id = $1
     LIMIT 1
     FOR UPDATE`,
    [roomId],
  );
  return rows[0] ?? null;
}

async function assertDurakRoomParticipantWithClient(
  client: PoolClient,
  roomId: string,
  userId: string,
): Promise<void> {
  const room = await client.query<{ game: string }>(
    `SELECT game
     FROM rooms
     WHERE id = $1
     FOR UPDATE`,
    [roomId],
  );
  if (!room.rows[0]) {
    throw new DurakReadinessError("Room not found.", "ROOM_NOT_FOUND");
  }
  if (room.rows[0].game !== "durak") {
    throw new DurakReadinessError(
      "Room is not a Durak room.",
      "INVALID_STATE",
    );
  }

  const participant = await client.query(
    `SELECT 1
     FROM room_players
     WHERE room_id = $1 AND user_id = $2 AND seat IN (0, 1)
     FOR KEY SHARE`,
    [roomId, userId],
  );
  if (!participant.rowCount) {
    throw new DurakReadinessError(
      "User is not a participant in this room.",
      "NOT_PARTICIPANT",
    );
  }
}

async function getReadinessPlayersWithClient(
  client: PoolClient,
  roomId: string,
): Promise<ReadinessPlayerRow[]> {
  const { rows } = await client.query<ReadinessPlayerRow>(
    `SELECT room_id, user_id::text AS user_id, seat, ready,
            ready_at, last_seen_at
     FROM durak_readiness_players
     WHERE room_id = $1
     ORDER BY seat
     FOR UPDATE`,
    [roomId],
  );
  return rows;
}

async function validateReadinessPlayerSeats(
  client: PoolClient,
  roomId: string,
): Promise<{
  roomPlayers: RoomPlayerRow[];
  readinessPlayers: ReadinessPlayerRow[];
}> {
  const roomPlayers = await getRoomPlayersWithClient(client, roomId);
  const readinessPlayers = await getReadinessPlayersWithClient(client, roomId);

  if (roomPlayers.length !== 2 || readinessPlayers.length !== 2) {
    throw new DurakReadinessError(
      "Readiness state must contain exactly two players.",
      "INVALID_STATE",
    );
  }

  for (const roomPlayer of roomPlayers) {
    if (roomPlayer.seat !== 0 && roomPlayer.seat !== 1) {
      throw new DurakReadinessError(
        "Room player has an invalid seat.",
        "INVALID_STATE",
      );
    }
    const readinessPlayer = readinessPlayers.find(
      (player) => player.user_id === roomPlayer.user_id,
    );
    if (!readinessPlayer || readinessPlayer.seat !== roomPlayer.seat) {
      throw new DurakReadinessError(
        "Readiness seat does not match room player seat.",
        "INVALID_STATE",
      );
    }
  }

  const seats = new Set(readinessPlayers.map((player) => player.seat));
  if (!seats.has(0) || !seats.has(1)) {
    throw new DurakReadinessError(
      "Readiness state must contain seats 0 and 1.",
      "INVALID_STATE",
    );
  }

  return { roomPlayers, readinessPlayers };
}

export async function createDurakReadinessWithClient(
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
    throw new DurakReadinessError(
      "Room not found.",
      "ROOM_NOT_FOUND",
    );
  }
  if (roomResult.rows[0].game !== "durak") {
    throw new DurakReadinessError(
      "Room is not a Durak room.",
      "INVALID_STATE",
    );
  }
  if (roomResult.rows[0].status !== "ready") {
    throw new DurakReadinessError(
      "Room is not ready for readiness.",
      "ROOM_NOT_READY",
    );
  }

  const roomPlayers = await getRoomPlayersWithClient(client, roomId);
  if (roomPlayers.length !== 2) return { created: false };
  if (
    roomPlayers.some((player) => player.seat !== 0 && player.seat !== 1) ||
    !roomPlayers.some((player) => player.seat === 0) ||
    !roomPlayers.some((player) => player.seat === 1)
  ) {
    throw new DurakReadinessError(
      "Room players do not have seats 0 and 1.",
      "INVALID_STATE",
    );
  }

  const existingGame = await client.query(
    "SELECT 1 FROM durak_games WHERE room_id = $1",
    [roomId],
  );
  const existingReadiness = await client.query<{ status: string }>(
    "SELECT status FROM durak_readiness WHERE room_id = $1",
    [roomId],
  );
  if (existingGame.rows[0]) {
    if (!existingReadiness.rows[0]) {
      throw new DurakReadinessError(
        "A game already exists without readiness.",
        "INVALID_STATE",
      );
    }
    return { created: false };
  }
  if (existingReadiness.rows[0]) return { created: false };
  const recentTransition = await client.query<{ recent: boolean }>(
    `SELECT (
       r.created_at > NOW() - INTERVAL '60 seconds'
       OR EXISTS (
         SELECT 1
         FROM room_players
         WHERE room_id = r.id
           AND joined_at > NOW() - INTERVAL '60 seconds'
       )
     ) AS recent
     FROM rooms r
     WHERE r.id = $1`,
    [roomId],
  );
  if (!recentTransition.rows[0]?.recent) {
    throw new DurakReadinessError(
      "Room readiness recovery window has expired.",
      "ROOM_NOT_READY",
    );
  }

  const inserted = await client.query<{ room_id: string }>(
    `INSERT INTO durak_readiness (
       room_id, status, expires_at, created_at, updated_at, finished_at
     )
     VALUES (
       $1, 'waiting',
       NOW() + INTERVAL '30 seconds',
       NOW(), NOW(), NULL
     )
     ON CONFLICT (room_id) DO NOTHING
     RETURNING room_id`,
    [roomId],
  );
  if (!inserted.rows[0]) return { created: false };

  for (const player of roomPlayers) {
    await client.query(
      `INSERT INTO durak_readiness_players (
         room_id, user_id, seat, ready, ready_at, last_seen_at
       )
       VALUES ($1, $2, $3, false, NULL, NOW())
       ON CONFLICT (room_id, user_id) DO NOTHING`,
      [roomId, player.user_id, player.seat],
    );
  }

  return { created: true };
}

export async function createDurakReadiness(
  roomId: string,
): Promise<{ created: boolean }> {
  return inTransactionWithRetry(async (client) => {
    await lockDurakActivityWithClient(client);
    return createDurakReadinessWithClient(client, roomId);
  });
}

export async function cleanupExpiredDurakReadinesses(): Promise<number> {
  return inTransactionWithRetry(async (client) => {
    await lockDurakActivityWithClient(client);
    const { rows } = await client.query<{ room_id: string }>(
      `SELECT room_id
       FROM durak_readiness
       WHERE status = 'waiting'
         AND (
           expires_at <= NOW()
           OR EXISTS (
             SELECT 1
             FROM durak_readiness_players rp
             WHERE rp.room_id = durak_readiness.room_id
               AND rp.last_seen_at < NOW() - INTERVAL '10 minutes'
           )
         )
       ORDER BY expires_at
         LIMIT 100
       FOR UPDATE SKIP LOCKED`,
    );

    for (const row of rows) {
      const players = await getReadinessPlayersWithClient(
        client,
        row.room_id,
      );
      const readyCount = players.filter((player) => player.ready).length;
      await client.query(
        `UPDATE durak_readiness
         SET status = 'expired', updated_at = NOW(), finished_at = NOW()
         WHERE room_id = $1 AND status = 'waiting'`,
        [row.room_id],
      );

      if (readyCount === 1) {
        const readyPlayer = players.find((player) => player.ready);
        if (readyPlayer) {
          await matchReadyPlayerWithClient(client, readyPlayer.user_id);
        }
      }
    }

    return rows.length;
  });
}

async function matchReadyPlayerWithClient(
  client: PoolClient,
  readyUserId: string,
): Promise<string | null> {
  await client.query(
    `UPDATE matchmaking_queue
     SET status = 'expired', updated_at = NOW()
     WHERE user_id = $1
       AND status = 'queued'
       AND expires_at <= NOW()`,
    [readyUserId],
  );

  const existingQueue = await client.query<{ id: string }>(
    `SELECT id
     FROM matchmaking_queue
     WHERE user_id = $1
       AND status = 'queued'
       AND expires_at > NOW()
     LIMIT 1
     FOR UPDATE`,
    [readyUserId],
  );

  await expireIncompleteDurakReadinessWithClient(client, {
    userId: readyUserId,
    game: "durak",
  });
  const activeReadyRoom = await findOtherActiveRoomWithClient(
    client,
    readyUserId,
    undefined,
    { ignoreStaleWaitingDurakRooms: true },
  );
  if (activeReadyRoom) {
    await client.query(
      `UPDATE matchmaking_queue
       SET status = 'cancelled', updated_at = NOW()
       WHERE user_id = $1 AND status = 'queued'`,
      [readyUserId],
    );
    return null;
  }

  if (!existingQueue.rows[0]) {
    await client.query(
      `INSERT INTO matchmaking_queue (
         game, mode, user_id, status, expires_at, created_at, updated_at
       )
       VALUES (
         'durak', '1v1', $1, 'queued',
         NOW() + INTERVAL '5 minutes', NOW(), NOW()
       )
       ON CONFLICT DO NOTHING`,
      [readyUserId],
    );
  }

  const candidate = await client.query<{
    id: string;
    user_id: string;
  }>(
    `SELECT id, user_id
     FROM matchmaking_queue
     WHERE game = 'durak'
       AND mode = '1v1'
       AND status = 'queued'
       AND expires_at > NOW()
       AND user_id <> $1
     ORDER BY created_at, id
     LIMIT 1
     FOR UPDATE SKIP LOCKED`,
    [readyUserId],
  );

  if (!candidate.rows[0]) return null;

  await expireIncompleteDurakReadinessWithClient(client, {
    userId: candidate.rows[0].user_id,
    game: "durak",
  });
  const candidateActiveRoom = await findOtherActiveRoomWithClient(
    client,
    candidate.rows[0].user_id,
    undefined,
    { ignoreStaleWaitingDurakRooms: true },
  );
  if (candidateActiveRoom) {
    await client.query(
      `UPDATE matchmaking_queue
       SET status = 'cancelled', updated_at = NOW()
       WHERE id = $1 AND status = 'queued'`,
      [candidate.rows[0].id],
    );
    return null;
  }

  const newRoomId = newRoomCode();
  await insertRoomWithClient(client, {
    id: newRoomId,
    game: "durak",
    private: false,
    status: "ready",
    playerIds: [candidate.rows[0].user_id, readyUserId],
  });

  await client.query(
    `UPDATE matchmaking_queue
     SET status = 'matched', room_id = $2, updated_at = NOW()
     WHERE id = $1 AND status = 'queued'`,
    [candidate.rows[0].id, newRoomId],
  );

  await client.query(
    `UPDATE matchmaking_queue
     SET status = 'matched', room_id = $2, updated_at = NOW()
     WHERE user_id = $1
       AND status = 'queued'
       AND room_id IS NULL`,
    [readyUserId, newRoomId],
  );

  await createDurakReadinessWithClient(client, newRoomId);
  return newRoomId;
}

async function reconcileReadinessWithClient(
  client: PoolClient,
  roomId: string,
  viewerId: string,
): Promise<{
  readiness: ReadinessRow;
  players: ReadinessPlayerRow[];
  newRoomId: string | null;
}> {
  const readiness = await lockReadinessWithClient(client, roomId);
  if (!readiness) {
    throw new DurakReadinessError(
      "Readiness session not found.",
      "READINESS_NOT_FOUND",
    );
  }

  const validated = await validateReadinessPlayerSeats(client, roomId);
  let players = validated.readinessPlayers;
  let newRoomId: string | null = null;

  if (readiness.status === "waiting") {
    const expired = await client.query<{ expired: boolean }>(
      `SELECT $1::timestamptz <= NOW() AS expired`,
      [readiness.expires_at],
    );

    if (expired.rows[0]?.expired) {
      const readyCount = players.filter((player) => player.ready).length;
      await client.query(
        `UPDATE durak_readiness
         SET status = 'expired', updated_at = NOW(), finished_at = NOW()
         WHERE room_id = $1`,
        [roomId],
      );

      if (readyCount === 1) {
        const readyPlayer = players.find((player) => player.ready);
        if (readyPlayer) {
          newRoomId = await matchReadyPlayerWithClient(
            client,
            readyPlayer.user_id,
          );
        }
      }

      players = await getReadinessPlayersWithClient(client, roomId);
      const refreshed = await lockReadinessWithClient(client, roomId);
      if (!refreshed) {
        throw new DurakReadinessError(
          "Readiness session disappeared.",
          "INVALID_STATE",
        );
      }
      return { readiness: refreshed, players, newRoomId };
    }
  }

  const activeNewRoom = await findActiveDurakRoomWithClient(client, {
    userId: viewerId,
    game: "durak",
    excludeRoomId: roomId,
  });
  newRoomId = activeNewRoom?.room_id ?? null;
  return { readiness, players, newRoomId };
}

export async function getDurakReadinessState(
  roomId: string,
  userId: string,
): Promise<DurakReadinessPublicState> {
  return inTransactionWithRetry(async (client) => {
    await lockDurakActivityWithClient(client);
    await assertDurakRoomParticipantWithClient(client, roomId, userId);
    await createDurakReadinessWithClient(client, roomId);

    await client.query(
      `UPDATE durak_readiness_players
       SET last_seen_at = NOW()
       WHERE room_id = $1 AND user_id = $2`,
      [roomId, userId],
    );

    const reconciled = await reconcileReadinessWithClient(
      client,
      roomId,
      userId,
    );
    const viewerRow = reconciled.players.find(
      (player) => player.user_id === userId,
    );
    if (!viewerRow) {
      throw new DurakReadinessError(
        "Readiness player not found.",
        "NOT_PARTICIPANT",
      );
    }

    const remainingResult = await client.query<{ remaining_seconds: number }>(
      `SELECT GREATEST(
         0,
         CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())))::integer
       ) AS remaining_seconds
       FROM durak_readiness
       WHERE room_id = $1`,
      [roomId],
    );

    let outcome: DurakReadinessOutcome = "waiting";
    if (reconciled.readiness.status === "started") outcome = "started";
    if (reconciled.readiness.status === "expired") {
      if (viewerRow.ready) {
        outcome = reconciled.newRoomId ? "matched" : "searching";
      } else {
        outcome = "left";
      }
    }

    return {
      roomId,
      status: reconciled.readiness.status,
      expiresAt: reconciled.readiness.expires_at.toISOString(),
      remainingSeconds:
        reconciled.readiness.status === "waiting"
          ? Number(remainingResult.rows[0]?.remaining_seconds ?? 0)
          : 0,
      started: reconciled.readiness.status === "started",
      outcome,
      newRoomId: reconciled.newRoomId,
      players: reconciled.players.map((player) => ({
        userId: player.user_id,
        seat: player.seat as 0 | 1,
        ready: player.ready,
        lastSeenAt: player.last_seen_at.toISOString(),
      })),
    };
  });
}

export async function confirmDurakReady(
  roomId: string,
  userId: string,
): Promise<DurakReadinessPublicState> {
  return inTransactionWithRetry(async (client) => {
    await lockDurakActivityWithClient(client);
    await assertDurakRoomParticipantWithClient(client, roomId, userId);
    await createDurakReadinessWithClient(client, roomId);
    const readiness = await lockReadinessWithClient(client, roomId);
    if (!readiness) {
      throw new DurakReadinessError(
        "Readiness session not found.",
        "READINESS_NOT_FOUND",
      );
    }

    const reconciled = await reconcileReadinessWithClient(
      client,
      roomId,
      userId,
    );
    if (reconciled.readiness.status !== "waiting") {
      return getDurakReadinessStateAfterLock(
        reconciled,
        roomId,
        userId,
      );
    }

    await client.query(
      `UPDATE durak_readiness_players
       SET ready = true, ready_at = COALESCE(ready_at, NOW()),
           last_seen_at = NOW()
       WHERE room_id = $1 AND user_id = $2`,
      [roomId, userId],
    );

    const players = await getReadinessPlayersWithClient(client, roomId);
    if (players.filter((player) => player.ready).length !== 2) {
      const remaining = await client.query<{ remaining_seconds: number }>(
        `SELECT GREATEST(
           0,
           CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())))::integer
         ) AS remaining_seconds
         FROM durak_readiness
         WHERE room_id = $1`,
        [roomId],
      );
      return {
        roomId,
        status: "waiting",
        expiresAt: reconciled.readiness.expires_at.toISOString(),
        remainingSeconds:
          Number(remaining.rows[0]?.remaining_seconds ?? 0),
        started: false,
        outcome: "waiting",
        newRoomId: null,
        players: players.map((player) => ({
          userId: player.user_id,
          seat: player.seat as 0 | 1,
          ready: player.ready,
          lastSeenAt: player.last_seen_at.toISOString(),
        })),
      };
    }

    await client.query(
      `UPDATE durak_readiness
       SET status = 'started', updated_at = NOW(), finished_at = NOW()
       WHERE room_id = $1 AND status = 'waiting'`,
      [roomId],
    );
    await createDurakGameWithClient(client, roomId);

    const started = await lockReadinessWithClient(client, roomId);
    if (!started) {
      throw new DurakReadinessError(
        "Readiness session disappeared.",
        "INVALID_STATE",
      );
    }
    const finalPlayers = await getReadinessPlayersWithClient(client, roomId);

    return {
      roomId,
      status: "started",
      expiresAt: started.expires_at.toISOString(),
      remainingSeconds: 0,
      started: true,
      outcome: "started",
      newRoomId: null,
      players: finalPlayers.map((player) => ({
        userId: player.user_id,
        seat: player.seat as 0 | 1,
        ready: player.ready,
        lastSeenAt: player.last_seen_at.toISOString(),
      })),
    };
  });
}

async function getDurakReadinessStateAfterLock(
  reconciled: {
    readiness: ReadinessRow;
    players: ReadinessPlayerRow[];
    newRoomId: string | null;
  },
  roomId: string,
  userId: string,
): Promise<DurakReadinessPublicState> {
  const viewerRow = reconciled.players.find(
    (player) => player.user_id === userId,
  );
  let outcome: DurakReadinessOutcome = "waiting";
  if (reconciled.readiness.status === "started") outcome = "started";
  if (reconciled.readiness.status === "expired") {
    outcome = viewerRow?.ready
      ? (reconciled.newRoomId ? "matched" : "searching")
      : "left";
  }
  return {
    roomId,
    status: reconciled.readiness.status,
    expiresAt: reconciled.readiness.expires_at.toISOString(),
    remainingSeconds: 0,
    started: reconciled.readiness.status === "started",
    outcome,
    newRoomId: reconciled.newRoomId,
    players: reconciled.players.map((player) => ({
      userId: player.user_id,
      seat: player.seat as 0 | 1,
      ready: player.ready,
      lastSeenAt: player.last_seen_at.toISOString(),
    })),
  };
}
