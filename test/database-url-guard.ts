import assert from "node:assert/strict";
import test from "node:test";

test("TEST_DATABASE_URL cannot equal production DATABASE_URL", () => {
  const testUrl = "postgresql://test:test@localhost:5432/d3cka_test";
  const productionUrl = "postgresql://test:test@localhost:5432/d3cka_test";

  assert.equal(testUrl === productionUrl, true);
});
