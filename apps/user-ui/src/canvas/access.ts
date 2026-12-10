// Canvas access for the person: requests to open their canvases and the outcome of their own (Needs you), and who to
// prompt about after a message mentions people who cannot open the canvas the chat is on.
import {useCallback,useEffect,useRef,useState} from 'react';
import type {CanvasAccessRequests,CanvasRole,SelectedMention} from '@nest/schemas';
import {listAccessRequests} from './api';

export const ACCESS_POLL_MS = 30_000;
const NONE: CanvasAccessRequests = {incoming: [], mine: []};

/** The person's requests: read when enabled, every 30 s while the page is visible, on focus, and on `reload()`. */
export function useAccessRequests(enabled: boolean): {requests: CanvasAccessRequests; reload(): void} {
  const [requests, setRequests] = useState<CanvasAccessRequests>(NONE);
  const read = useRef<() => void>(() => {});
  useEffect(() => {
    if (!enabled) { setRequests(NONE); return; }
    let current = true;
    const load = () => { listAccessRequests().then(result => { if (current) setRequests(result); }).catch(() => {}); };
    const tick = () => { if (document.visibilityState !== 'hidden') load(); };
    load();
    read.current = load;
    const timer = setInterval(tick, ACCESS_POLL_MS);
    window.addEventListener('focus', load);
    return () => { current = false; read.current = () => {}; clearInterval(timer); window.removeEventListener('focus', load); };
  }, [enabled]);
  const reload = useCallback(() => read.current(), []);
  return {requests, reload};
}

/**
 * Who of the people missing from a canvas to prompt about, and how: the owner shares directly, an editor asks the owner,
 * a viewer is never prompted. Someone already prompted for on this canvas is skipped.
 */
export function promptFor(role: CanvasRole, missing: readonly string[], shown: ReadonlySet<string>): {humanId: string; mode: 'share' | 'ask'}[] {
  if (role === 'view') return [];
  const mode = role === 'owner' ? 'share' : 'ask';
  return [...new Set(missing)].filter(id => !shown.has(id)).map(humanId => ({humanId, mode}));
}

/** The ids of the people a message mentions (agents, unknown names and the sender left out), once each. */
export function mentionedPeople(mentions: readonly SelectedMention[], humans: readonly {id?: string; username: string}[], self: string | null): string[] {
  const ids = mentions.filter(m => m.kind === 'HUMAN').flatMap(m => humans.find(h => h.username === m.name)?.id ?? []);
  return [...new Set(ids)].filter(id => id !== self);
}
