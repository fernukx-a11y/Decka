export function createRequestSequence() {
  let sequence = 0;

  return {
    next() {
      sequence += 1;
      return sequence;
    },
    current() {
      return sequence;
    },
    isCurrent(request: number) {
      return request === sequence;
    },
  };
}

export function createSequentialPoll<Timer>(
  task: () => Promise<void>,
  intervalMs: number,
  schedule: (callback: () => void, delayMs: number) => Timer,
  cancel: (timer: Timer) => void,
) {
  let started = false;
  let stopped = false;
  let timer: Timer | undefined;

  const run = async () => {
    if (stopped) return;
    try {
      await task();
    } finally {
      if (!stopped) {
        timer = schedule(() => void run(), intervalMs);
      }
    }
  };

  return {
    start(initialDelayMs = 0) {
      if (started || stopped) return;
      started = true;
      timer = schedule(() => void run(), initialDelayMs);
    },
    stop() {
      stopped = true;
      if (timer !== undefined) cancel(timer);
    },
  };
}
