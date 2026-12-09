import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    telegramId: text("telegram_id").unique(),
    devKey: text("dev_key").unique(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull().default(""),
    username: text("username"),
    photoUrl: text("photo_url"),
    privateProfile: boolean("private_profile").notNull().default(false),
    allowTelegramLink: boolean("allow_telegram_link").notNull().default(true),
    showMatchHistory: boolean("show_match_history").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "users_one_auth_identity",
      sql`(${table.telegramId} IS NOT NULL AND ${table.devKey} IS NULL) OR (${table.telegramId} IS NULL AND ${table.devKey} IS NOT NULL)`,
    ),
  ],
);

export const rooms = pgTable(
  "rooms",
  {
    id: varchar("id", { length: 8 }).primaryKey(),
    game: text("game").notNull(),
    mode: text("mode").notNull().default("1v1"),
    isPrivate: boolean("is_private").notNull().default(true),
    status: text("status").notNull().default("waiting"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("rooms_mode_supported", sql`${table.mode} = '1v1'`),
    check(
      "rooms_status_supported",
      sql`${table.status} IN ('waiting', 'ready')`,
    ),
    index("rooms_created_at_idx").on(table.createdAt),
  ],
);

export const roomPlayers = pgTable(
  "room_players",
  {
    roomId: varchar("room_id", { length: 8 })
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    seat: integer("seat").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.userId] }),
    uniqueIndex("room_players_seat_unique").on(table.roomId, table.seat),
    check("room_players_seat_supported", sql`${table.seat} IN (0, 1)`),
  ],
);

export const matchmakingQueue = pgTable(
  "matchmaking_queue",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    game: text("game").notNull(),
    mode: text("mode").notNull().default("1v1"),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("queued"),
    roomId: varchar("room_id", { length: 8 }).references(() => rooms.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" })
      .notNull()
      .default(sql`NOW() + INTERVAL '5 minutes'`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("matchmaking_mode_supported", sql`${table.mode} = '1v1'`),
    check(
      "matchmaking_status_supported",
      sql`${table.status} IN ('queued', 'matched', 'cancelled', 'expired')`,
    ),
    uniqueIndex("matchmaking_one_active_per_user")
      .on(table.userId)
      .where(sql`${table.status} = 'queued'`),
    index("matchmaking_waiting_idx").on(
      table.game,
      table.mode,
      table.createdAt,
    ),
    index("matchmaking_expiry_idx").on(table.status, table.expiresAt),
  ],
);

export const matchHistory = pgTable(
  "match_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: varchar("room_id", { length: 8 }).references(() => rooms.id, {
      onDelete: "set null",
    }),
    game: text("game").notNull(),
    result: text("result").notNull(),
    finishedAt: timestamp("finished_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "match_history_result_supported",
      sql`${table.result} IN ('win', 'loss', 'finished')`,
    ),
    index("match_history_finished_at_idx").on(table.finishedAt),
  ],
);

export const matchParticipants = pgTable(
  "match_participants",
  {
    matchId: uuid("match_id")
      .notNull()
      .references(() => matchHistory.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
  },
  (table) => [primaryKey({ columns: [table.matchId, table.userId] })],
);

export const durakGames = pgTable(
  "durak_games",
  {
    roomId: varchar("room_id", { length: 8 })
      .primaryKey()
      .references(() => rooms.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("waiting"),
    phase: text("phase").notNull().default("waiting"),
    attackerSeat: integer("attacker_seat"),
    defenderSeat: integer("defender_seat"),
    trumpSuit: text("trump_suit"),
    trumpCard: jsonb("trump_card"),
    deckCards: jsonb("deck_cards")
      .notNull()
      .default(sql`'[]'::jsonb`),
    tableCards: jsonb("table_cards")
      .notNull()
      .default(sql`'[]'::jsonb`),
    discardCards: jsonb("discard_cards")
      .notNull()
      .default(sql`'[]'::jsonb`),
    winnerUserId: uuid("winner_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    winnerSeat: integer("winner_seat"),
    version: integer("version").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", {
      withTimezone: true,
      mode: "date",
    }),
  },
  (table) => [
    check(
      "durak_games_status_supported",
      sql`${table.status} IN ('waiting', 'playing', 'finished')`,
    ),
    check(
      "durak_games_phase_supported",
      sql`${table.phase} IN ('waiting', 'attacking', 'defending', 'finished')`,
    ),
    check(
      "durak_games_attacker_seat_supported",
      sql`${table.attackerSeat} IS NULL OR ${table.attackerSeat} BETWEEN 0 AND 3`,
    ),
    check(
      "durak_games_defender_seat_supported",
      sql`${table.defenderSeat} IS NULL OR ${table.defenderSeat} BETWEEN 0 AND 3`,
    ),
    check(
      "durak_games_trump_suit_supported",
      sql`${table.trumpSuit} IS NULL OR ${table.trumpSuit} IN ('spades', 'clubs', 'diamonds', 'hearts')`,
    ),
    check(
      "durak_games_winner_seat_supported",
      sql`${table.winnerSeat} IS NULL OR ${table.winnerSeat} BETWEEN 0 AND 3`,
    ),
    check(
      "durak_games_version_supported",
      sql`${table.version} >= 0`,
    ),
    check(
      "durak_games_attacker_defender_distinct",
      sql`${table.attackerSeat} IS NULL OR ${table.defenderSeat} IS NULL OR ${table.attackerSeat} <> ${table.defenderSeat}`,
    ),
    check(
      "durak_games_winner_pair_supported",
      sql`(${table.winnerUserId} IS NULL AND ${table.winnerSeat} IS NULL) OR (${table.winnerUserId} IS NOT NULL AND ${table.winnerSeat} IS NOT NULL)`,
    ),
    check(
      "durak_games_finished_state_supported",
      sql`(${table.status} = 'finished' AND ${table.phase} = 'finished' AND ${table.finishedAt} IS NOT NULL AND ${table.winnerUserId} IS NOT NULL AND ${table.winnerSeat} IS NOT NULL) OR (${table.status} <> 'finished')`,
    ),
    index("durak_games_status_updated_at_idx").on(
      table.status,
      table.updatedAt,
    ),
  ],
);

export const durakHands = pgTable(
  "durak_hands",
  {
    roomId: varchar("room_id", { length: 8 })
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    seat: integer("seat").notNull(),
    cards: jsonb("cards")
      .notNull()
      .default(sql`'[]'::jsonb`),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.userId] }),
    uniqueIndex("durak_hands_room_seat_unique").on(table.roomId, table.seat),
    check(
      "durak_hands_seat_supported",
      sql`${table.seat} BETWEEN 0 AND 3`,
    ),
    foreignKey({
      columns: [table.roomId, table.userId],
      foreignColumns: [roomPlayers.roomId, roomPlayers.userId],
    }).onDelete("cascade"),
  ],
);

export const durakMoves = pgTable(
  "durak_moves",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: varchar("room_id", { length: 8 })
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    action: text("action").notNull(),
    actionData: jsonb("action_data")
      .notNull()
      .default(sql`'{}'::jsonb`),
    version: integer("version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("durak_moves_room_sequence_unique").on(
      table.roomId,
      table.sequence,
    ),
    check(
      "durak_moves_sequence_supported",
      sql`${table.sequence} >= 1`,
    ),
    check(
      "durak_moves_action_supported",
      sql`${table.action} IN ('attack', 'defend', 'throw', 'take', 'finish_throwing', 'finish_defense', 'give_up')`,
    ),
    check(
      "durak_moves_version_supported",
      sql`${table.version} >= 0`,
    ),
    foreignKey({
      columns: [table.roomId, table.userId],
      foreignColumns: [roomPlayers.roomId, roomPlayers.userId],
    }).onDelete("cascade"),
    index("durak_moves_room_created_at_idx").on(
      table.roomId,
      table.createdAt,
    ),
  ],
);

export const durakReadiness = pgTable(
  "durak_readiness",
  {
    roomId: varchar("room_id", { length: 8 })
      .primaryKey()
      .references(() => rooms.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("waiting"),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    createdAt: timestamp("created_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", {
      withTimezone: true,
      mode: "date",
    }),
  },
  (table) => [
    check(
      "durak_readiness_status_supported",
      sql`status IN ('waiting', 'started', 'expired', 'cancelled')`,
    ),
    check(
      "durak_readiness_expiry_supported",
      sql`expires_at > created_at`,
    ),
    index("durak_readiness_status_expires_at_idx").on(
      table.status,
      table.expiresAt,
    ),
  ],
);

export const durakReadinessPlayers = pgTable(
  "durak_readiness_players",
  {
    roomId: varchar("room_id", { length: 8 }).notNull(),
    userId: uuid("user_id").notNull(),
    seat: integer("seat").notNull(),
    ready: boolean("ready").notNull().default(false),
    readyAt: timestamp("ready_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastSeenAt: timestamp("last_seen_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.userId] }),
    uniqueIndex("durak_readiness_players_room_seat_unique").on(
      table.roomId,
      table.seat,
    ),
    foreignKey({
      columns: [table.roomId],
      foreignColumns: [durakReadiness.roomId],
    }).onDelete("cascade"),
    check(
      "durak_readiness_players_seat_supported",
      sql`seat IN (0, 1)`,
    ),
    check(
      "durak_readiness_players_ready_at_supported",
      sql`(ready = false AND ready_at IS NULL) OR (ready = true AND ready_at IS NOT NULL)`,
    ),
    foreignKey({
      columns: [table.roomId, table.userId],
      foreignColumns: [roomPlayers.roomId, roomPlayers.userId],
    }).onDelete("cascade"),
    index("durak_readiness_players_last_seen_at_idx").on(
      table.lastSeenAt,
    ),
  ],
);
