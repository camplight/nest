/** Trailing debounce: keeps only the newest value and commits it after `ms`, or at once on `flush`. */
export function createTrailingCommit<T>(commit: (value: T) => void, ms: number) {
  let pending: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const next = pending;
    pending = null;
    if (next) commit(next.value);
  }
  return {
    push(value: T) {
      pending = { value };
      clearTimeout(timer);
      timer = setTimeout(flush, ms);
    },
    flush,
    hasPending: () => pending !== null,
  };
}

/**
 * Latest-wins, serialised saves: one save runs at a time; requests made meanwhile collapse into the
 * newest, sent when the running save finishes. A failure drops the queue and calls `onError`;
 * `onIdle` runs when the queue drains after a success.
 */
export function createLatestSaver<T>(save: (value: T) => Promise<void>, hooks: { onError: (error: unknown) => void; onIdle?: () => void }) {
  let running = false;
  let queued: { value: T } | null = null;
  async function request(first: T) {
    if (running) { queued = { value: first }; return; }
    running = true;
    let value = first;
    for (;;) {
      try { await save(value); } catch (error) {
        queued = null; running = false; hooks.onError(error); return;
      }
      if (!queued) break;
      value = queued.value; queued = null;
    }
    running = false;
    hooks.onIdle?.();
  }
  return { request, isRunning: () => running };
}
