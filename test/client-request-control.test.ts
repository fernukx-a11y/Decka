import assert from "node:assert/strict";
import test from "node:test";

import {
  createRequestSequence,
  createSequentialPoll,
} from "@/lib/client-request-control";

test("sequential polling waits for a request before scheduling the next one", async () => {
  type Timer = { callback: () => void; cancelled: boolean; delay: number };
  const timers: Timer[] = [];
  const schedule = (callback: () => void, delay: number) => {
    const timer = { callback, cancelled: false, delay };
    timers.push(timer);
    return timer;
  };
  const cancel = (timer: Timer) => {
    timer.cancelled = true;
  };
  let releaseFirst: (() => void) | undefined;
  let calls = 0;
  let active = 0;
  let maxActive = 0;
  const poller = createSequentialPoll(
    async () => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (calls === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      active -= 1;
    },
    1000,
    schedule,
    cancel,
  );

  poller.start(1000);
  assert.equal(timers[0].delay, 1000);
  timers[0].callback();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(timers.length, 1);

  releaseFirst?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(timers.length, 2);
  timers[1].callback();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 2);
  assert.equal(maxActive, 1);

  poller.stop();
  assert.equal(timers[2].cancelled, true);
});

test("request sequence prevents an older response from becoming current again", () => {
  const requests = createRequestSequence();
  const earlier = requests.next();
  const later = requests.next();

  assert.equal(requests.isCurrent(later), true);
  assert.equal(requests.isCurrent(earlier), false);
  assert.equal(requests.current(), later);
});
