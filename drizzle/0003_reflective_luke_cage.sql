CREATE TABLE "durak_readiness" (
	"room_id" varchar(8) PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "durak_readiness_status_supported" CHECK (status IN ('waiting', 'started', 'expired', 'cancelled')),
	CONSTRAINT "durak_readiness_expiry_supported" CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE TABLE "durak_readiness_players" (
	"room_id" varchar(8) NOT NULL,
	"user_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"ready" boolean DEFAULT false NOT NULL,
	"ready_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "durak_readiness_players_room_id_user_id_pk" PRIMARY KEY("room_id","user_id"),
	CONSTRAINT "durak_readiness_players_seat_supported" CHECK (seat IN (0, 1)),
	CONSTRAINT "durak_readiness_players_ready_at_supported" CHECK ((ready = false AND ready_at IS NULL) OR (ready = true AND ready_at IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "durak_readiness" ADD CONSTRAINT "durak_readiness_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_readiness_players" ADD CONSTRAINT "durak_readiness_players_room_id_durak_readiness_room_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."durak_readiness"("room_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "durak_readiness_players" ADD CONSTRAINT "durak_readiness_players_room_id_user_id_room_players_room_id_user_id_fk" FOREIGN KEY ("room_id","user_id") REFERENCES "public"."room_players"("room_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "durak_readiness_status_expires_at_idx" ON "durak_readiness" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "durak_readiness_players_room_seat_unique" ON "durak_readiness_players" USING btree ("room_id","seat");--> statement-breakpoint
CREATE INDEX "durak_readiness_players_last_seen_at_idx" ON "durak_readiness_players" USING btree ("last_seen_at");