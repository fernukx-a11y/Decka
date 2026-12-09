import { randomUUID } from "node:crypto";
import { inTransactionWithRetry, query } from "@/lib/db";
import { STALE_LEGACY_DURAK_GAME_PREDICATE } from "@/lib/durak-game-lifecycle";
import type { PoolClient, QueryResultRow } from "pg";

export type Room = {
  id: string;
  game: string;
  mode: "1v1";
  private: boolean;
  playerIds: string[];
  status: "waiting" | "ready";
  createdAt: number;
};

export type RoomPlayer = {
  id: string;
  firstName: string;
  lastName: string;
  photoUrl: string | null;
  seat: number;
};

export type QueueStatus = {
  id: string;
  status: "queued" | "matched" | "cancelled" | "expired";
  roomId: string | null;
  remainingSeconds: number;
};

type RoomRow = QueryResultRow & {
  id: string;
  game: string;
  mode: "1v1";
  is_private: boolean;
  player_ids: string[];
  status: "waiting" | "ready";
  created_at: Date;
};

type QueueRow = QueryResultRow & {
  id: string;
  status: QueueStatus["status"];
  room_id: string | null;
};

type ActiveRoomConflict = {
  room_id: string;
  game?: string;
  room_status?: Room["status"];
  is_private?: boolean;
  participant_count?: number;
  age_seconds?: number;
};

function mapRoom(row: RoomRow): Room {
  return {
    id: row.id,
    game: row.game,
    mode: row.mode,
    private: row.is_private,
    playerIds: row.player_ids || [],
    status: row.status,
    createdAt: row.created_at.getTime(),
  };
}

async function getRoomWithClient(client: PoolClient, id: string) {
  const { rows } = await client.query<RoomRow>(
    `SELECT
       r.id, r.game, r.mode, r.is_private, r.status, r.created_at,
       COALESCE(
         ARRAY_AGG(rp.user_id::text ORDER BY rp.seat)
           FILTER (WHERE rp.user_id IS NOT NULL),
         ARRAY[]::text[]
       ) AS player_ids
     FROM rooms r
     LEFT JOIN room_players rp ON rp.room_id = r.id
     WHERE r.id = $1
     GROUP BY r.id`,
    [id],
  );
  return rows[0] ? mapRoom(rows[0]) : null;
}

export async function insertRoomWithClient(
  client: PoolClient,
  input: {
    id: string;
    game: string;
    private: boolean;
    status: Room["status"];
    playerIds: string[];
  },
) {
  await client.query(
    `INSERT INTO rooms (id, game, mode, is_private, status, created_by)
     VALUES ($1, $2, '1v1', $3, $4, $5)`,
    [
      input.id,
      input.game,
      input.private,
      input.status,
      input.playerIds[0],
    ],
  );

  for (const [seat, userId] of input.playerIds.entries()) {
    await client.query(
      "INSERT INTO room_players (room_id, user_id, seat) VALUES ($1, $2, $3)",
      [input.id, userId, seat],
    );
  }
}

export async function lockDurakActivityWithClient(
  client: PoolClient,
): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('durak'), hashtext('room-activity'))",
  );
}

export async function findActiveDurakRoomWithClient(
  client: PoolClient,
  input: {
    userId: string;
    game: string;
    excludeRoomId?: string;
  },
): Promise<{ room_id: string } | null> {
  const { rows } = await client.query<{ room_id: string }>(
    `SELECT rp.room_id
     FROM room_players rp
     INNER JOIN rooms r ON r.id = rp.room_id
     WHERE rp.user_id = $1
       AND r.game = $2
       AND (
         r.status = 'ready'
         OR EXISTS (
           SELECT 1
           FROM durak_games dg
           WHERE dg.room_id = rp.room_id
             AND dg.status = 'playing'
             AND NOT ${STALE_LEGACY_DURAK_GAME_PREDICATE}
         )
       )
       AND ($3::varchar IS NULL OR rp.room_id <> $3)
       AND (
         EXISTS (
           SELECT 1
           FROM durak_readiness dr
           WHERE dr.room_id = rp.room_id
             AND dr.status = 'waiting'
             AND dr.expires_at > NOW()
             AND (
               SELECT COUNT(*)
               FROM room_players rp2
               WHERE rp2.room_id = rp.room_id
                 AND rp2.seat IN (0, 1)
             ) = 2
             AND (
               SELECT COUNT(DISTINCT rp2.user_id)
               FROM room_players rp2
               WHERE rp2.room_id = rp.room_id
             ) = 2
             AND (
               SELECT COUNT(*)
               FROM durak_readiness_players drp
               WHERE drp.room_id = rp.room_id
                 AND drp.seat IN (0, 1)
             ) = 2
             AND (
               SELECT COUNT(DISTINCT drp.user_id)
               FROM durak_readiness_players drp
               WHERE drp.room_id = rp.room_id
             ) = 2
             AND (
               SELECT COUNT(*)
               FROM room_players rp2
               INNER JOIN durak_readiness_players drp
                 ON drp.room_id = rp2.room_id
                AND drp.user_id = rp2.user_id
                AND drp.seat = rp2.seat
               WHERE rp2.room_id = rp.room_id
             ) = 2
         )
         OR EXISTS (
           SELECT 1
           FROM durak_games dg
           WHERE dg.room_id = rp.room_id
             AND dg.status = 'playing'
             AND NOT ${STALE_LEGACY_DURAK_GAME_PREDICATE}
         )
         OR (
           NOT EXISTS (
             SELECT 1
             FROM durak_readiness dr
             WHERE dr.room_id = rp.room_id
           )
           AND NOT EXISTS (
             SELECT 1
             FROM durak_games dg
             WHERE dg.room_id = rp.room_id
           )
           AND (
             r.created_at > NOW() - INTERVAL '60 seconds'
             OR EXISTS (
               SELECT 1
               FROM room_players recent_player
               WHERE recent_player.room_id = rp.room_id
                 AND recent_player.joined_at > NOW() - INTERVAL '60 seconds'
             )
           )
           AND (
             SELECT COUNT(*)
             FROM room_players rp2
             WHERE rp2.room_id = rp.room_id
               AND rp2.seat IN (0, 1)
           ) = 2
           AND (
             SELECT COUNT(DISTINCT rp2.user_id)
             FROM room_players rp2
             WHERE rp2.room_id = rp.room_id
           ) = 2
         )
       )
     LIMIT 1
     FOR SHARE OF rp, r`,
    [input.userId, input.game, input.excludeRoomId ?? null],
  );
  return rows[0] ?? null;
}

export async function findOtherActiveRoomWithClient(
  client: PoolClient,
  userId: string,
  excludeRoomId?: string,
  options: { ignoreStaleWaitingDurakRooms?: boolean } = {},
): Promise<ActiveRoomConflict | null> {
  const activeDurakRoom = await findActiveDurakRoomWithClient(client, {
    userId,
    game: "durak",
    excludeRoomId,
  });
  if (activeDurakRoom) return activeDurakRoom;

  const { rows } = await client.query<ActiveRoomConflict>(
    `SELECT rp.room_id, r.game, r.status AS room_status, r.is_private,
            (SELECT COUNT(*)::integer
             FROM room_players rp2
             WHERE rp2.room_id = rp.room_id) AS participant_count,
            GREATEST(
              0,
              FLOOR(EXTRACT(EPOCH FROM (NOW() - r.created_at)))::integer
            ) AS age_seconds
     FROM room_players rp
     INNER JOIN rooms r ON r.id = rp.room_id
     WHERE rp.user_id = $1
       AND ($2::varchar IS NULL OR rp.room_id <> $2)
       AND (
         (
           r.status = 'waiting'
           AND NOT (
             $3::boolean
             AND r.game = 'durak'
             AND r.is_private
             AND r.created_at <= NOW() - INTERVAL '60 seconds'
             AND (
               SELECT COUNT(*)
               FROM room_players rp2
               WHERE rp2.room_id = rp.room_id
             ) = 1
             AND NOT EXISTS (
               SELECT 1
               FROM durak_readiness dr
               WHERE dr.room_id = rp.room_id
                 AND dr.status IN ('waiting', 'started')
             )
             AND NOT EXISTS (
               SELECT 1
               FROM durak_games dg
               WHERE dg.room_id = rp.room_id
                 AND dg.status = 'playing'
                 AND NOT ${STALE_LEGACY_DURAK_GAME_PREDICATE}
             )
           )
         )
         OR (r.status = 'ready' AND r.game <> 'durak')
       )
     ORDER BY r.created_at DESC
     LIMIT 1
     FOR SHARE OF rp, r`,
    [
      userId,
      excludeRoomId ?? null,
      options.ignoreStaleWaitingDurakRooms === true,
    ],
  );
  return rows[0] ?? null;
}

export async function expireIncompleteDurakReadinessWithClient(
  client: PoolClient,
  input: { userId: string; game: string },
): Promise<void> {
  await client.query(
    `UPDATE durak_readiness dr
     SET status = 'expired', updated_at = NOW(), finished_at = NOW()
     FROM rooms r
     WHERE r.id = dr.room_id
       AND r.game = $2
       AND r.status = 'ready'
       AND dr.status = 'waiting'
       AND EXISTS (
         SELECT 1
         FROM room_players rp
         WHERE rp.room_id = dr.room_id
           AND rp.user_id = $1
       )
       AND NOT (
         (
           SELECT COUNT(*)
           FROM room_players rp
           WHERE rp.room_id = dr.room_id
             AND rp.seat IN (0, 1)
         ) = 2
         AND (
           SELECT COUNT(DISTINCT rp.user_id)
           FROM room_players rp
           WHERE rp.room_id = dr.room_id
         ) = 2
         AND (
           SELECT COUNT(*)
           FROM durak_readiness_players drp
           WHERE drp.room_id = dr.room_id
             AND drp.seat IN (0, 1)
         ) = 2
         AND (
           SELECT COUNT(DISTINCT drp.user_id)
           FROM durak_readiness_players drp
           WHERE drp.room_id = dr.room_id
         ) = 2
         AND (
           SELECT COUNT(*)
           FROM room_players rp
           INNER JOIN durak_readiness_players drp
             ON drp.room_id = rp.room_id
            AND drp.user_id = rp.user_id
            AND drp.seat = rp.seat
           WHERE rp.room_id = dr.room_id
         ) = 2
       )`,
    [input.userId, input.game],
  );
}

function isUniqueViolation(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

export function newRoomCode() {
  return randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
}

export async function createRoom(input: {
  game: string;
  private: boolean;
  playerId: string;
}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const id = newRoomCode();
    try {
      return await inTransactionWithRetry(async (client) => {
        await lockDurakActivityWithClient(client);
        const queued = await client.query(
          `SELECT 1 FROM matchmaking_queue
           WHERE user_id = $1 AND status = 'queued' AND expires_at > NOW()
           LIMIT 1`,
          [input.playerId],
        );
        if (queued.rowCount) {
          throw new RoomJoinError(
            "Leave matchmaking before creating a room.",
            409,
          );
        }
        const activeRoom = await findOtherActiveRoomWithClient(
          client,
          input.playerId,
        );
        if (activeRoom) {
          throw new RoomJoinError(
            "You are already in an active room.",
            409,
          );
        }
        await insertRoomWithClient(client, {
          id,
          game: input.game,
          private: input.private,
          status: "waiting",
          playerIds: [input.playerId],
        });
        const room = await getRoomWithClient(client, id);
        if (!room) throw new Error("Created room could not be loaded.");
        return room;
      });
    } catch (error) {
      if (!isUniqueViolation(error) || attempt === 2) throw error;
    }
  }

  throw new Error("Could not allocate a unique room code.");
}

export async function getRoomById(id: string) {
  const { rows } = await query<RoomRow>(
    `SELECT
       r.id, r.game, r.mode, r.is_private, r.status, r.created_at,
       COALESCE(
         ARRAY_AGG(rp.user_id::text ORDER BY rp.seat)
           FILTER (WHERE rp.user_id IS NOT NULL),
         ARRAY[]::text[]
       ) AS player_ids
     FROM rooms r
     LEFT JOIN room_players rp ON rp.room_id = r.id
     WHERE r.id = $1
     GROUP BY r.id`,
    [id],
  );
  return rows[0] ? mapRoom(rows[0]) : null;
}

export async function getRoomPlayers(roomId: string) {
  const { rows } = await query<
    QueryResultRow & {
      id: string;
      first_name: string;
      last_name: string;
      photo_url: string | null;
      seat: number;
    }
  >(
    `SELECT u.id, u.first_name, u.last_name, u.photo_url, rp.seat
     FROM room_players rp
     INNER JOIN users u ON u.id = rp.user_id
     WHERE rp.room_id = $1
     ORDER BY rp.seat`,
    [roomId],
  );
  return rows.map((row) => ({
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    photoUrl: row.photo_url,
    seat: row.seat,
  })) satisfies RoomPlayer[];
}

export async function joinRoom(roomId: string, userId: string) {
  return inTransactionWithRetry(async (client) => {
    await lockDurakActivityWithClient(client);
    const roomResult = await client.query<{
      status: Room["status"];
      created_by: string;
    }>(
      "SELECT status, created_by FROM rooms WHERE id = $1 FOR UPDATE",
      [roomId],
    );
    if (!roomResult.rows[0]) {
      throw new RoomJoinError("Room not found.", 404);
    }

    const existing = await client.query(
      "SELECT 1 FROM room_players WHERE room_id = $1 AND user_id = $2",
      [roomId, userId],
    );
    if (existing.rowCount) {
      await client.query(
        `UPDATE matchmaking_queue
         SET status = 'cancelled', updated_at = NOW()
         WHERE user_id = $1 AND status = 'queued'`,
        [userId],
      );
      const room = await getRoomWithClient(client, roomId);
      if (!room) throw new Error("Room disappeared during join.");
      return room;
    }

    if (roomResult.rows[0].status !== "waiting") {
      throw new RoomJoinError("This room is no longer accepting players.", 409);
    }

    const roomCreatorId = roomResult.rows[0].created_by;
    if (roomCreatorId !== userId) {
      await client.query(
        `UPDATE matchmaking_queue
         SET status = 'expired', updated_at = NOW()
         WHERE user_id = $1 AND status = 'queued' AND expires_at <= NOW()`,
        [roomCreatorId],
      );
      const creatorQueue = await client.query(
        `SELECT 1 FROM matchmaking_queue
         WHERE user_id = $1 AND status = 'queued' AND expires_at > NOW()
         LIMIT 1`,
        [roomCreatorId],
      );
      const creatorActiveRoom = await findOtherActiveRoomWithClient(
        client,
        roomCreatorId,
        roomId,
      );
      if (creatorQueue.rowCount || creatorActiveRoom) {
        throw new RoomJoinError(
          "The room creator is already in another active session.",
          409,
        );
      }
    }

    await client.query(
      `UPDATE matchmaking_queue
       SET status = 'expired', updated_at = NOW()
       WHERE user_id = $1 AND status = 'queued' AND expires_at <= NOW()`,
      [userId],
    );
    const queued = await client.query(
      `SELECT 1 FROM matchmaking_queue
       WHERE user_id = $1 AND status = 'queued' AND expires_at > NOW()
       LIMIT 1`,
      [userId],
    );
    if (queued.rowCount) {
      throw new RoomJoinError(
        "Leave matchmaking before joining a room.",
        409,
      );
    }
    const activeRoom = await findOtherActiveRoomWithClient(
      client,
      userId,
      roomId,
    );
    if (activeRoom) {
      throw new RoomJoinError(
        "You are already in an active room.",
        409,
      );
    }

    const countResult = await client.query<{ player_count: string }>(
      "SELECT COUNT(*)::text AS player_count FROM room_players WHERE room_id = $1",
      [roomId],
    );
    if (Number(countResult.rows[0]?.player_count || 0) >= 2) {
      throw new RoomJoinError("This room is full.", 409);
    }

    await client.query(
      "INSERT INTO room_players (room_id, user_id, seat) VALUES ($1, $2, 1)",
      [roomId, userId],
    );
    await client.query("UPDATE rooms SET status = 'ready' WHERE id = $1", [
      roomId,
    ]);

    const room = await getRoomWithClient(client, roomId);
    if (!room) throw new Error("Joined room could not be loaded.");
    return room;
  });
}

export class RoomJoinError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 404 | 409,
  ) {
    super(message);
    this.name = "RoomJoinError";
  }
}

export async function enqueuePlayer(input: {
  game: string;
  playerId: string;
}): Promise<{ status: "queued"; queueId: string } | {
  status: "matched";
  queueId: string;
  roomId: string;
} | {
  status: "cancelled";
  queueId: null;
  roomId?: string;
}> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await inTransactionWithRetry(async (client) => {
        await lockDurakActivityWithClient(client);
        await client.query(
          `UPDATE matchmaking_queue
           SET status = 'expired', updated_at = NOW()
           WHERE game = $1 AND mode = '1v1'
             AND status = 'queued' AND expires_at <= NOW()`,
          [input.game],
        );

        const activeRoom = await findActiveDurakRoomWithClient(client, {
          userId: input.playerId,
          game: input.game,
        });
        if (activeRoom) {
          console.info("[matchmaking:enqueue-cancelled]", {
            reason: "active_durak_room",
            hasRoomId: true,
          });
          await client.query(
            `UPDATE matchmaking_queue
             SET status = 'cancelled', updated_at = NOW()
             WHERE user_id = $1
               AND game = $2
               AND mode = '1v1'
               AND status = 'queued'`,
            [input.playerId, input.game],
          );
          return {
            status: "cancelled",
            queueId: null,
            roomId: activeRoom.room_id,
          };
        }

        const otherActiveRoom = await findOtherActiveRoomWithClient(
          client,
          input.playerId,
          undefined,
          { ignoreStaleWaitingDurakRooms: true },
        );
        if (otherActiveRoom) {
          console.info("[matchmaking:enqueue-cancelled]", {
            reason: "other_active_room",
            hasRoomId: false,
            conflict: {
              game: otherActiveRoom.game,
              status: otherActiveRoom.room_status,
              isPrivate: otherActiveRoom.is_private,
              participantCount: otherActiveRoom.participant_count,
              ageSeconds: otherActiveRoom.age_seconds,
            },
          });
          await client.query(
            `UPDATE matchmaking_queue
             SET status = 'cancelled', updated_at = NOW()
             WHERE user_id = $1
               AND game = $2
               AND mode = '1v1'
               AND status = 'queued'`,
            [input.playerId, input.game],
          );
          return { status: "cancelled", queueId: null };
        }

        await expireIncompleteDurakReadinessWithClient(client, {
          userId: input.playerId,
          game: input.game,
        });

        const existing = await client.query<QueueRow>(
          `SELECT id, status, room_id
           FROM matchmaking_queue
           WHERE user_id = $1 AND status = 'queued' AND expires_at > NOW()
           ORDER BY created_at
           LIMIT 1`,
          [input.playerId],
        );
        if (existing.rows[0]) {
          return { status: "queued", queueId: existing.rows[0].id };
        }

        const candidate = await client.query<
          QueryResultRow & { id: string; user_id: string }
        >(
          `SELECT id, user_id
           FROM matchmaking_queue
           WHERE game = $1 AND mode = '1v1'
             AND status = 'queued' AND expires_at > NOW()
             AND user_id <> $2
           ORDER BY created_at, id
           LIMIT 1
           FOR UPDATE SKIP LOCKED`,
          [input.game, input.playerId],
        );

        if (!candidate.rows[0]) {
          const queued = await client.query<{ id: string }>(
            `INSERT INTO matchmaking_queue (game, mode, user_id, status)
             VALUES ($1, '1v1', $2, 'queued')
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [input.game, input.playerId],
          );
          if (queued.rows[0]) {
            return { status: "queued", queueId: queued.rows[0].id };
          }
          const existingAfterInsert = await client.query<{ id: string }>(
            `SELECT id
             FROM matchmaking_queue
             WHERE user_id = $1
               AND status = 'queued'
               AND expires_at > NOW()
             LIMIT 1`,
            [input.playerId],
          );
          if (!existingAfterInsert.rows[0]) {
            throw new Error("Could not retain player in matchmaking queue.");
          }
          return {
            status: "queued",
            queueId: existingAfterInsert.rows[0].id,
          };
        }

        await expireIncompleteDurakReadinessWithClient(client, {
          userId: candidate.rows[0].user_id,
          game: input.game,
        });
        const candidateActiveRoom = await findOtherActiveRoomWithClient(
          client,
          candidate.rows[0].user_id,
          undefined,
          { ignoreStaleWaitingDurakRooms: true },
        );
        if (candidateActiveRoom) {
          console.info("[matchmaking:candidate-skipped]", {
            reason: "candidate_has_active_room",
            currentPlayerRequeued: true,
            conflict: {
              game: candidateActiveRoom.game,
              status: candidateActiveRoom.room_status,
              isPrivate: candidateActiveRoom.is_private,
              participantCount: candidateActiveRoom.participant_count,
              ageSeconds: candidateActiveRoom.age_seconds,
            },
          });
          await client.query(
            `UPDATE matchmaking_queue
             SET status = 'cancelled', updated_at = NOW()
             WHERE id = $1 AND status = 'queued'`,
            [candidate.rows[0].id],
          );
          const requeued = await client.query<{ id: string }>(
            `INSERT INTO matchmaking_queue (game, mode, user_id, status)
             VALUES ($1, '1v1', $2, 'queued')
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [input.game, input.playerId],
          );
          if (requeued.rows[0]) {
            return { status: "queued", queueId: requeued.rows[0].id };
          }
          const existingQueued = await client.query<{ id: string }>(
            `SELECT id
             FROM matchmaking_queue
             WHERE user_id = $1
               AND status = 'queued'
               AND expires_at > NOW()
             LIMIT 1`,
            [input.playerId],
          );
          if (!existingQueued.rows[0]) {
            throw new Error("Could not return player to queue.");
          }
          return {
            status: "queued",
            queueId: existingQueued.rows[0].id,
          };
        }

        const roomId = newRoomCode();
        await insertRoomWithClient(client, {
          id: roomId,
          game: input.game,
          private: false,
          status: "ready",
          playerIds: [candidate.rows[0].user_id, input.playerId],
        });

        await client.query(
          `UPDATE matchmaking_queue
           SET status = 'matched', room_id = $2, updated_at = NOW()
           WHERE id = $1 AND status = 'queued'`,
          [candidate.rows[0].id, roomId],
        );
        const current = await client.query<{ id: string }>(
          `INSERT INTO matchmaking_queue (
             game, mode, user_id, status, room_id, updated_at
           )
           VALUES ($1, '1v1', $2, 'matched', $3, NOW())
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [input.game, input.playerId, roomId],
        );
        if (!current.rows[0]) {
          const existing = await client.query<{ id: string }>(
            `SELECT id
             FROM matchmaking_queue
             WHERE user_id = $1
               AND status = 'matched'
               AND room_id = $2
             LIMIT 1`,
            [input.playerId, roomId],
          );
          if (!existing.rows[0]) {
            throw new Error("Could not register matched player atomically.");
          }
          return {
            status: "matched",
            queueId: existing.rows[0].id,
            roomId,
          };
        }

        return {
          status: "matched",
          queueId: current.rows[0].id,
          roomId,
        };
      });
    } catch (error) {
      if (!isUniqueViolation(error) || attempt === 2) throw error;
    }
  }

  throw new Error("Could not complete matchmaking.");
}

export async function getQueueStatus(queueId: string, playerId: string) {
  await query(
    `UPDATE matchmaking_queue
     SET status = 'expired', updated_at = NOW()
     WHERE id = $1 AND user_id = $2
       AND status = 'queued' AND expires_at <= NOW()`,
    [queueId, playerId],
  );
  const { rows } = await query<
    QueueRow & { remaining_seconds: number }
  >(
    `SELECT id, status, room_id,
            GREATEST(
              0,
              CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())))::integer
            ) AS remaining_seconds
     FROM matchmaking_queue
     WHERE id = $1 AND user_id = $2
     LIMIT 1`,
    [queueId, playerId],
  );
  return rows[0]
    ? {
        id: rows[0].id,
        status: rows[0].status,
        roomId: rows[0].room_id,
        remainingSeconds: rows[0].remaining_seconds,
      } satisfies QueueStatus
    : null;
}

export async function cancelQueueEntry(queueId: string, playerId: string) {
  await query(
    `UPDATE matchmaking_queue
     SET status = CASE WHEN expires_at <= NOW() THEN 'expired' ELSE 'cancelled' END,
         updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND status = 'queued'`,
    [queueId, playerId],
  );
  return getQueueStatus(queueId, playerId);
}
