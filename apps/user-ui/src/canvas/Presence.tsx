// Live presence on the canvas: other people's cursors, the items they are moving, and who is here now.
import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import type {BoardCard, CanvasArea, PresenceHold, PresencePeer} from '@nest/schemas';
import {areaMembers} from './geometry';
import {EMPTY_PRESENCE, type PresenceClient, type RemoteHold} from './presenceClient';

type Shift = {dx: number; dy: number};
type Size = {w: number; h: number};
export type HeldItem = {key: string; kind: 'card' | 'area'; id: string; name: string; colour: string};
/** Where other people's moves and resizes put cards and areas right now (before they are saved). */
export type RemoteLayout = {
  cardShift: ReadonlyMap<string, Shift>; cardSize: ReadonlyMap<string, Size>;
  areaShift: ReadonlyMap<string, Shift>; areaSize: ReadonlyMap<string, Size>;
  held: readonly HeldItem[];
};
export const NO_REMOTE: RemoteLayout = {cardShift: new Map(), cardSize: new Map(), areaShift: new Map(), areaSize: new Map(), held: []};

export function remoteLayout(holds: ReadonlyMap<string, RemoteHold>, cards: readonly BoardCard[], areas: readonly CanvasArea[]): RemoteLayout {
  if (!holds.size) return NO_REMOTE;
  const cardShift = new Map<string, Shift>(), cardSize = new Map<string, Size>(), areaShift = new Map<string, Shift>(), areaSize = new Map<string, Size>();
  const held: HeldItem[] = [];
  const cardIds = new Set(cards.map(c => c.channelId));
  for (const [key, {hold, peer}] of holds) {
    const {kind, id} = hold.target;
    if (kind === 'card' ? !cardIds.has(id) : !areas.some(a => a.id === id)) continue;
    held.push({key, kind, id, name: peer.name, colour: peer.colour});
    const size = hold.w !== undefined && hold.h !== undefined ? {w: hold.w, h: hold.h} : null;
    const shift = {dx: hold.dx ?? 0, dy: hold.dy ?? 0};
    if (kind === 'card') {
      if (size) cardSize.set(id, size); else cardShift.set(id, shift);
    } else if (size) areaSize.set(id, size);
    else {
      const members = areaMembers(id, [...cards], [...areas]);
      areaShift.set(id, shift);
      for (const nested of members.areas) areaShift.set(nested, shift);
      for (const member of members.cards) cardShift.set(member, shift);
    }
  }
  return {cardShift, cardSize, areaShift, areaSize, held};
}

type PreviewLike = {kind: string; id?: string; dx?: number; dy?: number; w?: number; h?: number};
/** The local drag the surface shows, as the hold everyone else sees; null for gestures that move nothing saved live. */
export function holdFromPreview(preview: PreviewLike | null): PresenceHold | null {
  if (!preview?.id) return null;
  switch (preview.kind) {
    case 'card': return {target: {kind: 'card', id: preview.id}, dx: preview.dx, dy: preview.dy};
    case 'card-size': return {target: {kind: 'card', id: preview.id}, w: preview.w, h: preview.h};
    case 'area': return {target: {kind: 'area', id: preview.id}, dx: preview.dx, dy: preview.dy};
    case 'resize': return {target: {kind: 'area', id: preview.id}, w: preview.w, h: preview.h};
    default: return null;
  }
}

/** How long a let-go hold stays drawn while its save has not reached this board yet. */
export const SETTLE_MS = 3000;
type Ending = {entry: RemoteHold; version: number; until: number};
/**
 * When someone lets go, their card or area stays where they left it until the saved move reaches this board (the item's
 * version changes), so it never jumps back first; at most SETTLE_MS. `previous` is the last live holds seen.
 */
export function settleHolds(current: ReadonlyMap<string, RemoteHold>, ending: ReadonlyMap<string, Ending>, previous: ReadonlyMap<string, RemoteHold>,
  versionOf: (key: string) => number | undefined, now: number) {
  const next = new Map<string, Ending>();
  for (const [key, value] of ending) next.set(key, value);
  for (const [key, entry] of previous) {
    const version = versionOf(key);
    if (!current.has(key) && version !== undefined) next.set(key, {entry, version, until: now + SETTLE_MS});
  }
  for (const [key, value] of next) if (current.has(key) || versionOf(key) !== value.version || now >= value.until) next.delete(key);
  const holds: ReadonlyMap<string, RemoteHold> = next.size ? new Map([...[...next].map(([key, value]) => [key, value.entry] as const), ...current]) : current;
  return {holds, ending: next as ReadonlyMap<string, Ending>, live: current, nextExpiry: next.size ? Math.min(...[...next.values()].map(v => v.until)) : null};
}
/** Live holds plus the ones settling (see settleHolds), re-checked when the board changes and when a settle times out. */
export function useSettledHolds(holds: ReadonlyMap<string, RemoteHold>, cards: readonly BoardCard[], areas: readonly CanvasArea[]) {
  const state = useRef<{ending: ReadonlyMap<string, Ending>; live: ReadonlyMap<string, RemoteHold>}>({ending: new Map(), live: EMPTY_PRESENCE.holds});
  const [tick, setTick] = useState(0);
  const result = useMemo(() => {
    const cardVersions = new Map(cards.map(c => [`card:${c.channelId}`, c.version]));
    const areaVersions = new Map(areas.map(a => [`area:${a.id}`, a.version]));
    return settleHolds(holds, state.current.ending, state.current.live, key => cardVersions.get(key) ?? areaVersions.get(key), Date.now());
    // tick re-runs it when a settle times out.
  }, [holds, cards, areas, tick]);
  state.current = {ending: result.ending, live: result.live};
  useEffect(() => {
    if (result.nextExpiry === null) return;
    const timer = setTimeout(() => setTick(n => n + 1), Math.max(0, result.nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [result.nextExpiry]);
  return result.holds;
}

const NO_CLIENT ={subscribe: () => () => {}, snapshot: () => EMPTY_PRESENCE};
type Source = Pick<PresenceClient, 'subscribe' | 'snapshot'>;
/** Re-renders only when other people's holds change (not on every cursor move). */
export const useRemoteHolds = (client: Source | null | undefined) => {
  const source = client ?? NO_CLIENT;
  return useSyncExternalStore(source.subscribe, () => source.snapshot().holds, () => EMPTY_PRESENCE.holds);
};
export const usePeers = (client: Source | null | undefined) => {
  const source = client ?? NO_CLIENT;
  return useSyncExternalStore(source.subscribe, () => source.snapshot().peers, () => EMPTY_PRESENCE.peers);
};

/** Other people's pointers, in canvas units inside the world, drawn at the same size at any zoom. */
export function Cursors({peers, zoom}: {peers: readonly PresencePeer[]; zoom: number}) {
  return <>{peers.map(peer => peer.cursor ? <div key={peer.id} className="canvas-cursor" aria-hidden="true"
    style={{transform: `translate(${peer.cursor.x}px, ${peer.cursor.y}px) scale(${1 / zoom})`, ['--cursor' as string]: peer.colour}}>
    <svg width="16" height="18" viewBox="0 0 16 18"><path d="M1 1 L1 15 L5 11 L8 17 L10.5 16 L7.6 10 L13 10 Z"/></svg>
    <span>{peer.name}</span>
  </div> : null)}</>;
}
export function LiveCursors({client, zoom}: {client: Source | null | undefined; zoom: number}) {
  return <Cursors peers={usePeers(client)} zoom={zoom}/>;
}

/** Outlines in the holder's colour around cards and areas someone else is moving. */
export function HeldOutlines({items}: {items: readonly (HeldItem & {x: number; y: number; w: number; h: number})[]}) {
  return <>{items.map(item => <div key={item.key} className={`canvas-held is-${item.kind}`} aria-hidden="true"
    style={{transform: `translate(${item.x}px, ${item.y}px)`, width: item.w, height: item.h, ['--held' as string]: item.colour}}>
    <span>{item.name}</span>
  </div>)}</>;
}

const MAX_FACES = 4;
/** One face per person: their tab with a cursor on the canvas if any. */
export function facePeople(peers: readonly PresencePeer[]) {
  const byHuman = new Map<string, PresencePeer>();
  for (const peer of peers) {
    const seen = byHuman.get(peer.humanId);
    if (!seen || (!seen.cursor && peer.cursor)) byHuman.set(peer.humanId, peer);
  }
  const people = [...byHuman.values()];
  return {shown: people.slice(0, MAX_FACES), more: Math.max(0, people.length - MAX_FACES)};
}
export function Faces({peers, onLookAt}: {peers: readonly PresencePeer[]; onLookAt(peer: PresencePeer): void}) {
  const {shown, more} = facePeople(peers);
  if (!shown.length) return null;
  return <span className="canvas-here" role="group" aria-label="Here now">
    {shown.map(peer => <button key={peer.id} type="button" className="canvas-here-face" style={{['--cursor' as string]: peer.colour}}
      aria-label={`${peer.name} is here`} title={`${peer.name} is here. Show where`} onClick={() => onLookAt(peer)}>
      {peer.name.slice(0, 1).toUpperCase()}
    </button>)}
    {more ? <span className="canvas-here-more">+{more}</span> : null}
  </span>;
}
export function HereNow({client, onLookAt}: {client: Source | null | undefined; onLookAt(peer: PresencePeer): void}) {
  return <Faces peers={usePeers(client)} onLookAt={onLookAt}/>;
}
