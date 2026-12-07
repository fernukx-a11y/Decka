import {
  boolean,
  check,
  index,
  integer,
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
