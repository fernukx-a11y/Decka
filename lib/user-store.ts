import { randomUUID } from "node:crypto";
import { inTransaction, query } from "@/lib/db";
import type { TelegramUser } from "./telegram-auth";

export type PrivacySettings = {
  privateProfile: boolean;
  allowTelegramLink: boolean;
  showMatchHistory: boolean;
};

export type UserAccount = {
  id: string;
  telegramId: string | null;
  firstName: string;
  lastName: string;
  username: string | null;
  photoUrl: string | null;
  privacy: PrivacySettings;
  createdAt: number;
  updatedAt: number;
};

export type MatchRecord = {
  id: string;
  roomId: string | null;
  game: string;
  playerIds: string[];
  result: "win" | "loss" | "finished";
  finishedAt: number;
};

type UserRow = {
  id: string;
  telegram_id: string | null;
  first_name: string;
  last_name: string;
  username: string | null;
  photo_url: string | null;
  private_profile: boolean;
  allow_telegram_link: boolean;
  show_match_history: boolean;
  created_at: Date;
  updated_at: Date;
};

type MatchRow = {
  id: string;
  room_id: string | null;
  game: string;
  result: MatchRecord["result"];
  finished_at: Date;
};

function mapUser(row: UserRow): UserAccount {
  return {
    id: row.id,
    telegramId: row.telegram_id,
    firstName: row.first_name,
    lastName: row.last_name,
    username: row.username,
    photoUrl: row.photo_url,
    privacy: {
      privateProfile: row.private_profile,
      allowTelegramLink: row.allow_telegram_link,
      showMatchHistory: row.show_match_history,
    },
    createdAt: row.created_at.getTime(),
    updatedAt: row.updated_at.getTime(),
  };
}

function mapMatch(row: MatchRow, playerIds: string[]): MatchRecord {
  return {
    id: row.id,
    roomId: row.room_id,
    game: row.game,
    playerIds,
    result: row.result,
    finishedAt: row.finished_at.getTime(),
  };
}

export async function upsertTelegramUser(telegram: TelegramUser) {
  const { rows } = await query<UserRow>(
    `INSERT INTO users (
       telegram_id, first_name, last_name, username, photo_url
     )
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (telegram_id) DO UPDATE SET
       first_name = EXCLUDED.first_name,
       last_name = EXCLUDED.last_name,
       username = EXCLUDED.username,
       photo_url = EXCLUDED.photo_url,
       updated_at = NOW()
     RETURNING *`,
    [
      String(telegram.id),
      telegram.first_name,
      telegram.last_name || "",
      telegram.username || null,
      telegram.photo_url || null,
    ],
  );

  return mapUser(rows[0]);
}

export async function getOrCreateDevUser() {
  const { rows } = await query<UserRow>(
    `INSERT INTO users (dev_key, first_name)
     VALUES ('browser-dev', 'Игрок')
     ON CONFLICT (dev_key) DO UPDATE
       SET updated_at = users.updated_at
     RETURNING *`,
  );

  return mapUser(rows[0]);
}

export async function getUserById(id: string) {
  const { rows } = await query<UserRow>(
    "SELECT * FROM users WHERE id = $1 LIMIT 1",
    [id],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function updatePrivacy(
  id: string,
  privacy: Partial<PrivacySettings>,
) {
  const { rows } = await query<UserRow>(
    `UPDATE users SET
       private_profile = COALESCE($2::boolean, private_profile),
       allow_telegram_link = COALESCE($3::boolean, allow_telegram_link),
       show_match_history = COALESCE($4::boolean, show_match_history),
       updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      id,
      privacy.privateProfile ?? null,
      privacy.allowTelegramLink ?? null,
      privacy.showMatchHistory ?? null,
    ],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function addMatch(
  match: Omit<MatchRecord, "id" | "finishedAt">,
) {
  return inTransaction(async (client) => {
    const id = randomUUID();
    const { rows } = await client.query<MatchRow>(
      `INSERT INTO match_history (id, room_id, game, result)
       VALUES ($1, $2, $3, $4)
       RETURNING id, room_id, game, result, finished_at`,
      [id, match.roomId, match.game, match.result],
    );

    await client.query(
      `INSERT INTO match_participants (match_id, user_id)
       SELECT $1, unnest($2::uuid[])`,
      [id, match.playerIds],
    );

    return mapMatch(rows[0], match.playerIds);
  });
}

export async function getMatchesForUser(id: string) {
  const { rows } = await query<MatchRow & { player_ids: string[] }>(
    `SELECT
       m.id, m.room_id, m.game, m.result, m.finished_at,
       ARRAY(
         SELECT mp2.user_id::text
         FROM match_participants mp2
         WHERE mp2.match_id = m.id
         ORDER BY mp2.user_id
       ) AS player_ids
     FROM match_history m
     INNER JOIN match_participants mp ON mp.match_id = m.id
     WHERE mp.user_id = $1
     ORDER BY m.finished_at DESC`,
    [id],
  );

  return rows.map((row) => mapMatch(row, row.player_ids));
}

export async function getPublicProfile(id: string, viewerId: string | null) {
  const user = await getUserById(id);
  if (!user) return null;

  const isOwner = viewerId === id;
  if (user.privacy.privateProfile && !isOwner) {
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      username: null,
      photoUrl: user.photoUrl,
      privateProfile: true,
      allowTelegramLink: false,
      showMatchHistory: false,
      matches: [],
      games: [],
    };
  }

  const matches = user.privacy.showMatchHistory || isOwner
    ? await getMatchesForUser(id)
    : [];

  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    photoUrl: user.photoUrl,
    privateProfile: user.privacy.privateProfile,
    allowTelegramLink: user.privacy.allowTelegramLink,
    showMatchHistory: user.privacy.showMatchHistory,
    matches,
    games: [...new Set(matches.map((match) => match.game))],
  };
}
