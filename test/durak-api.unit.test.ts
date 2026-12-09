import assert from "node:assert/strict";
import test from "node:test";

import { durakStoreErrorResponse } from "@/app/api/rooms/[id]/game/route";
import { DurakStoreError } from "@/lib/durak-store";
import { getMatchmakingRoomId } from "@/components/game-mode-menu";
import { logReadinessError } from "@/app/api/rooms/[id]/readiness/route";

test("Durak API maps stale state to conflict", () => {
  const response = durakStoreErrorResponse(
    new DurakStoreError("stale", "STALE_VERSION"),
  );
  assert.equal(response.status, 409);
});

test("Durak API maps not-participant and invalid move", () => {
  const forbidden = durakStoreErrorResponse(
    new DurakStoreError("forbidden", "NOT_PARTICIPANT"),
  );
  const invalid = durakStoreErrorResponse(
    new DurakStoreError("invalid", "INVALID_MOVE"),
  );
  assert.equal(forbidden.status, 403);
  assert.equal(invalid.status, 422);
});

test("cancelled matchmaking with active room resolves existing room", () => {
  assert.equal(
    getMatchmakingRoomId({
      status: "cancelled",
      roomId: "ROOM123",
    }),
    "ROOM123",
  );
});

test("cancelled matchmaking without room has no false success", () => {
  assert.equal(
    getMatchmakingRoomId({ status: "cancelled" }),
    null,
  );
});

test("readiness PostgreSQL error logging is structured", () => {
  const originalError = console.error;
  let captured: unknown[] = [];
  console.error = (...args: unknown[]) => {
    captured = args;
  };
  try {
    const error = Object.assign(new Error("relation is missing"), {
      code: "42P01",
    });
    logReadinessError("get", error);
  } finally {
    console.error = originalError;
  }

  assert.equal(captured[0], "[readiness]");
  assert.deepEqual(captured[1], {
    stage: "get",
    errorName: "Error",
    errorMessage: "relation is missing",
    postgresCode: "42P01",
  });
});
