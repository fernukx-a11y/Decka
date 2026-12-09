import assert from "node:assert/strict";
import test from "node:test";

import { durakStoreErrorResponse } from "@/app/api/rooms/[id]/game/route";
import { runReadinessCleanup } from "@/app/api/cron/readiness-cleanup/route";
import {
  getReadinessResponse,
  postReadinessResponse,
} from "@/app/api/rooms/[id]/readiness/route";
import { DurakStoreError } from "@/lib/durak-store";
import { DurakReadinessError } from "@/lib/durak-readiness-store";
import {
  getMatchmakingRoomId,
  hasConfirmedReadinessParticipants,
} from "@/components/game-mode-menu";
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

test("matchmaking room is confirmed only for two distinct active participants", () => {
  const state = {
    roomId: "ROOM123",
    status: "waiting" as const,
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
    remainingSeconds: 30,
    started: false,
    outcome: "waiting" as const,
    newRoomId: null,
    players: [
      { userId: "user-1", seat: 0 as const, ready: false, lastSeenAt: "" },
      { userId: "user-2", seat: 1 as const, ready: false, lastSeenAt: "" },
    ],
  };

  assert.equal(hasConfirmedReadinessParticipants(state, "ROOM123"), true);
  assert.equal(
    hasConfirmedReadinessParticipants(
      { ...state, players: state.players.slice(0, 1) },
      "ROOM123",
    ),
    false,
  );
  assert.equal(
    hasConfirmedReadinessParticipants(
      {
        ...state,
        players: [
          state.players[0],
          { ...state.players[1], userId: state.players[0].userId },
        ],
      },
      "ROOM123",
    ),
    false,
  );
  assert.equal(
    hasConfirmedReadinessParticipants(
      { ...state, status: "expired" },
      "ROOM123",
    ),
    false,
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

test("matchmaking readiness diagnostics distinguish timeout from participant count", async () => {
  const warnings: unknown[][] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    const response = await getReadinessResponse(
      "viewer",
      "ROOM123",
      {
        getState: async () => ({
          roomId: "ROOM123",
          status: "expired",
          expiresAt: new Date().toISOString(),
          remainingSeconds: 0,
          started: false,
          outcome: "left",
          newRoomId: null,
          players: [
            { userId: "private-user-1", seat: 0, ready: true, lastSeenAt: "" },
            { userId: "private-user-2", seat: 1, ready: false, lastSeenAt: "" },
          ],
        }),
        confirmReady: async () => {
          throw new Error("not used");
        },
      },
      true,
    );

    assert.equal(response.status, 200);
  } finally {
    console.warn = originalWarn;
  }

  assert.deepEqual(warnings, [
    [
      "[readiness:matchmaking-verification]",
      {
        roomIdMatches: true,
        status: "expired",
        remainingSeconds: 0,
        playerCount: 2,
        distinctUserCount: 2,
        distinctSeatCount: 2,
        seats: [0, 1],
      },
    ],
  ]);
});

test("unauthenticated readiness API requests do not invoke store operations", async () => {
  let calls = 0;
  const dependencies = {
    getState: async () => {
      calls += 1;
      throw new Error("must not be called");
    },
    confirmReady: async () => {
      calls += 1;
      throw new Error("must not be called");
    },
  };

  const getResponse = await getReadinessResponse(null, "ROOM123", dependencies);
  const postResponse = await postReadinessResponse(
    null,
    "ROOM123",
    dependencies,
  );
  assert.equal(getResponse.status, 401);
  assert.equal(postResponse.status, 401);
  assert.equal(calls, 0);
});

test("readiness API rejects nonparticipants without returning player state", async () => {
  const privateState = {
    roomId: "ROOM123",
    status: "expired" as const,
    expiresAt: null,
    remainingSeconds: 0,
    started: false,
    outcome: "left" as const,
    newRoomId: null,
    players: [
      {
        userId: "private-user-id",
        seat: 0 as const,
        ready: true,
        lastSeenAt: "",
      },
    ],
  };
  const dependencies = {
    getState: async () => {
      throw new DurakReadinessError("not a participant", "NOT_PARTICIPANT");
    },
    confirmReady: async () => privateState,
  };

  const response = await getReadinessResponse(
    "stranger",
    "ROOM123",
    dependencies,
  );
  const body = await response.text();
  assert.equal(response.status, 403);
  assert.equal(body.includes("private-user-id"), false);
  assert.deepEqual(JSON.parse(body), {
    error: "You are not a participant in this room.",
  });
});

test("readiness cleanup cron requires a secret and runs only for authorized requests", async () => {
  let calls = 0;
  const cleanup = async () => {
    calls += 1;
    return 3;
  };
  const noSecret = await runReadinessCleanup(
    new Request("https://example.test/api/cron/readiness-cleanup"),
    "",
    cleanup,
  );
  const unauthorized = await runReadinessCleanup(
    new Request("https://example.test/api/cron/readiness-cleanup", {
      headers: { authorization: "Bearer wrong" },
    }),
    "expected",
    cleanup,
  );
  assert.equal(noSecret.status, 503);
  assert.equal(unauthorized.status, 401);
  assert.equal(calls, 0);

  const authorized = await runReadinessCleanup(
    new Request("https://example.test/api/cron/readiness-cleanup", {
      headers: { authorization: "Bearer expected" },
    }),
    "expected",
    cleanup,
  );
  assert.equal(authorized.status, 200);
  assert.deepEqual(await authorized.json(), { expired: 3 });
  assert.equal(calls, 1);
});
