CREATE TABLE "match_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" varchar(8),
	"game" text NOT NULL,
	"result" text NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_history_result_supported" CHECK ("match_history"."result" IN ('win', 'loss', 'finished'))
);
--> statement-breakpoint
CREATE TABLE "match_participants" (
	"match_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "match_participants_match_id_user_id_pk" PRIMARY KEY("match_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "matchmaking_queue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"game" text NOT NULL,
	"mode" text DEFAULT '1v1' NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"room_id" varchar(8),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "matchmaking_mode_supported" CHECK ("matchmaking_queue"."mode" = '1v1'),
	CONSTRAINT "matchmaking_status_supported" CHECK ("matchmaking_queue"."status" IN ('queued', 'matched', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "room_players" (
	"room_id" varchar(8) NOT NULL,
	"user_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_players_room_id_user_id_pk" PRIMARY KEY("room_id","user_id"),
	CONSTRAINT "room_players_seat_supported" CHECK ("room_players"."seat" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" varchar(8) PRIMARY KEY NOT NULL,
	"game" text NOT NULL,
	"mode" text DEFAULT '1v1' NOT NULL,
	"is_private" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rooms_mode_supported" CHECK ("rooms"."mode" = '1v1'),
	CONSTRAINT "rooms_status_supported" CHECK ("rooms"."status" IN ('waiting', 'ready'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"telegram_id" text,
	"dev_key" text,
	"first_name" text NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"username" text,
	"photo_url" text,
	"private_profile" boolean DEFAULT false NOT NULL,
	"allow_telegram_link" boolean DEFAULT true NOT NULL,
	"show_match_history" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_telegram_id_unique" UNIQUE("telegram_id"),
	CONSTRAINT "users_dev_key_unique" UNIQUE("dev_key"),
	CONSTRAINT "users_one_auth_identity" CHECK (("users"."telegram_id" IS NOT NULL AND "users"."dev_key" IS NULL) OR ("users"."telegram_id" IS NULL AND "users"."dev_key" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "match_history" ADD CONSTRAINT "match_history_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_match_id_match_history_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."match_history"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_participants" ADD CONSTRAINT "match_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchmaking_queue" ADD CONSTRAINT "matchmaking_queue_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchmaking_queue" ADD CONSTRAINT "matchmaking_queue_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_players" ADD CONSTRAINT "room_players_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_players" ADD CONSTRAINT "room_players_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_history_finished_at_idx" ON "match_history" USING btree ("finished_at");--> statement-breakpoint
CREATE UNIQUE INDEX "matchmaking_one_active_per_user" ON "matchmaking_queue" USING btree ("user_id") WHERE "matchmaking_queue"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "matchmaking_waiting_idx" ON "matchmaking_queue" USING btree ("game","mode","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "room_players_seat_unique" ON "room_players" USING btree ("room_id","seat");--> statement-breakpoint
CREATE INDEX "rooms_created_at_idx" ON "rooms" USING btree ("created_at");