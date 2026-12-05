/**
 * Lets opportunistic triggers, such as the window regaining focus, reload data
 * only when it is older than `minAgeMs`. Focus fires on every click back from
 * DevTools or another window; reloading each time repeats requests whose data
 * a timer or an action refreshed seconds earlier.
 *
 * `load` always reloads and records the time. Timers and explicit actions
 * use it. `loadIfStale` is for focus and visibility events. `touch` records
 * data that was loaded elsewhere, for example by the initial shell load.
 */
export function createRefreshGate(load: () => void, minAgeMs: number, now: () => number = Date.now) {
  let loadedAt = Number.NEGATIVE_INFINITY;
  const loadNow = () => {
    loadedAt = now();
    load();
  };
  return {
    load: loadNow,
    loadIfStale: () => {
      if (now() - loadedAt >= minAgeMs) loadNow();
    },
    touch: () => {
      loadedAt = now();
    },
  };
}

/** Window focus reloads data at most this often. */
export const FOCUS_REFRESH_MIN_AGE_MS = 30_000;
