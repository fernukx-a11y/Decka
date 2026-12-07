ALTER TABLE "matchmaking_queue" DROP CONSTRAINT "matchmaking_status_supported";--> statement-breakpoint
ALTER TABLE "matchmaking_queue" ADD COLUMN "expires_at" timestamp with time zone DEFAULT NOW() + INTERVAL '5 minutes' NOT NULL;--> statement-breakpoint
CREATE INDEX "matchmaking_expiry_idx" ON "matchmaking_queue" USING btree ("status","expires_at");--> statement-breakpoint
ALTER TABLE "matchmaking_queue" ADD CONSTRAINT "matchmaking_status_supported" CHECK ("matchmaking_queue"."status" IN ('queued', 'matched', 'cancelled', 'expired'));