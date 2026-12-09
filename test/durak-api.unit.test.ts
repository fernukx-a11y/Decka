import assert from "node:assert/strict";
import test from "node:test";

import { durakStoreErrorResponse } from "@/app/api/rooms/[id]/game/route";
import { DurakStoreError } from "@/lib/durak-store";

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
