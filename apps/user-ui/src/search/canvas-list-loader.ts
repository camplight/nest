// Ctrl K's Canvases group: stale-while-revalidate. The last list shows at once and every open fetches it again, so
// new, renamed and deleted canvases catch up. A failed fetch keeps the last good list (before any: the group is left out)
// and is tried again on the next open. Sign-out (reset) clears it and drops a reply still in flight, so the next
// person to sign in never sees the previous one's canvases.
import type {SearchCanvas} from './search-model';

export function createCanvasListLoader(fetch: () => Promise<SearchCanvas[]>, set: (list: SearchCanvas[] | null) => void) {
  let session = 0, loading = false;
  return {
    load() {
      if (loading) return;
      loading = true;
      const mine = session;
      void fetch().then(list => { if (mine === session) set(list); }).catch(() => undefined)
        .finally(() => { if (mine === session) loading = false; });
    },
    reset() { session += 1; loading = false; set(null); },
  };
}
