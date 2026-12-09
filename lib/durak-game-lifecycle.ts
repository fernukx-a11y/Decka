export const STALE_LEGACY_DURAK_GAME_PREDICATE = `(
  dg.status = 'playing'
  AND EXISTS (
    SELECT 1
    FROM durak_readiness legacy_readiness
    WHERE legacy_readiness.room_id = dg.room_id
      AND legacy_readiness.status = 'expired'
      AND dg.started_at < legacy_readiness.created_at
      AND EXISTS (
        SELECT 1
        FROM durak_readiness_players legacy_player
        WHERE legacy_player.room_id = legacy_readiness.room_id
          AND legacy_player.ready IS FALSE
      )
  )
)`;
