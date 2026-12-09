CREATE TABLE "durak_games" (
	"room_id" varchar(8) PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"phase" text DEFAULT 'waiting' NOT NULL,
	"attacker_seat" integer,
	"defender_seat" integer,
	"trump_suit" text,
	"trump_card" jsonb,
	"deck_cards" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"table_cards" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"discard_cards" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"winner_user_id" uuid,
	"winner_seat" integer,
	"version" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "durak_games_status_supported" CHECK ("durak_games"."status" IN ('waiting', 'playing', 'finished')),
	CONSTRAINT "durak_games_phase_supported" CHECK ("durak_games"."phase" IN ('waiting', 'attacking', 'defending', 'finished')),
	CONSTRAINT "durak_games_attacker_seat_supported" CHECK ("durak_games"."attacker_seat" IS NULL OR "durak_games"."attacker_seat" BETWEEN 0 AND 3),
	CONSTRAINT "durak_games_defender_seat_supported" CHECK ("durak_games"."defender_seat" IS NULL OR "durak_games"."defender_seat" BETWEEN 0 AND 3),
	CONSTRAINT "durak_games_trump_suit_supported" CHECK ("durak_games"."trump_suit" IS NULL OR "durak_games"."trump_suit" IN ('spades', 'clubs', 'diamonds', 'hearts')),
	CONSTRAINT "durak_games_winner_seat_supported" CHECK ("durak_games"."winner_seat" IS NULL OR "durak_games"."winner_seat" BETWEEN 0 AND 3),
	CONSTRAINT "durak_games_version_supported" CHECK ("durak_games"."version" >= 0),
	CONSTRAINT "durak_games_attacker_defender_distinct" CHECK ("durak_games"."attacker_seat" IS NULL OR "durak_games"."defender_seat" IS NULL OR "durak_games"."attacker_seat" <> "durak_games"."defender_seat"),
	CONSTRAINT "durak_games_winner_pair_supported" CHECK (("durak_games"."winner_user_id" IS NULL AND "durak_games"."winner_seat" IS NULL) OR ("durak_games"."winner_user_id" IS NOT NULL AND "durak_games"."winner_seat" IS NOT NULL)),
	CONSTRAINT "durak_games_finished_state_supported" CHECK (("durak_games"."status" = 'finished' AND "durak_games"."phase" = 'finished' AND "durak_games"."finished_at" IS NOT NULL AND "durak_games"."winner_user_id" IS NOT NULL AND "durak_games"."winner_seat" IS NOT NULL) OR ("durak_games"."status" <> 'finished'))
);
--> statement-breakpoint
CREATE TABLE "durak_hands" (
	"room_id" varchar(8) NOT NULL,
	"user_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"cards" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "durak_hands_room_id_user_id_pk" PRIMARY KEY("room_id","user_id"),
	CONSTRAINT "durak_hands_seat_supported" CHECK ("durak_hands"."seat" BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE TABLE "durak_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" varchar(8) NOT NULL,
	"sequence" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"action_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "durak_moves_sequence_supported" CHECK ("durak_moves"."sequence" >= 1),
	CONSTRAINT "durak_moves_action_supported" CHECK ("durak_moves"."action" IN ('attack', 'defend', 'throw', 'take', 'finish_throwing', 'finish_defense', 'give_up')),
	CONSTRAINT "durak_moves_version_supported" CHECK ("durak_moves"."version" >= 0)
);
--> statement-breakpoint
ALTER TABLE "durak_games" ADD CONSTRAINT "durak_games_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_games" ADD CONSTRAINT "durak_games_winner_user_id_users_id_fk" FOREIGN KEY ("winner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_hands" ADD CONSTRAINT "durak_hands_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_hands" ADD CONSTRAINT "durak_hands_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_hands" ADD CONSTRAINT "durak_hands_room_id_user_id_room_players_room_id_user_id_fk" FOREIGN KEY ("room_id","user_id") REFERENCES "public"."room_players"("room_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_moves" ADD CONSTRAINT "durak_moves_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_moves" ADD CONSTRAINT "durak_moves_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_moves" ADD CONSTRAINT "durak_moves_room_id_user_id_room_players_room_id_user_id_fk" FOREIGN KEY ("room_id","user_id") REFERENCES "public"."room_players"("room_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "durak_games_status_updated_at_idx" ON "durak_games" USING btree ("status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "durak_hands_room_seat_unique" ON "durak_hands" USING btree ("room_id","seat");--> statement-breakpoint
CREATE UNIQUE INDEX "durak_moves_room_sequence_unique" ON "durak_moves" USING btree ("room_id","sequence");--> statement-breakpoint
CREATE INDEX "durak_moves_room_created_at_idx" ON "durak_moves" USING btree ("room_id","created_at");