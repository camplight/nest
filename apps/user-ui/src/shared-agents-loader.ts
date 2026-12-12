import type {PickerShared} from './components/NewChatMenu';

/**
 * Loads something on first need (teammates' shared agents, the service agent's name). One load runs at a time; a
 * failure is logged and not kept, so the next need tries again. `reset` (sign-out) drops an answer still in flight, so
 * one person's answer never reaches the next.
 */
export function createRetryingLoader<T>(
  fetch: () => Promise<T>, onLoaded: (value: T) => void, what: string,
  warn: (message: string, error: unknown) => void = console.warn,
) {
  let generation = 0;
  let inFlight: number | null = null;
  return {
    /** `loaded`: the answer is already in hand. */
    load(loaded: boolean) {
      if (loaded || inFlight === generation) return;
      const mine = generation;
      inFlight = mine;
      void fetch()
        .then(value => { if (mine === generation) onLoaded(value); })
        .catch(error => { if (mine === generation) warn(`Could not load ${what}`, error); })
        .finally(() => { if (inFlight === mine) inFlight = null; });
    },
    reset() { generation++; inFlight = null; },
  };
}

/** Teammates' shared agents, for the New chat picker and the Agents page. */
export function createSharedAgentsLoader(
  fetch: () => Promise<PickerShared[]>, onLoaded: (agents: PickerShared[]) => void,
  warn: (message: string, error: unknown) => void = console.warn,
) {
  return createRetryingLoader(fetch, onLoaded, 'shared agents', warn);
}
