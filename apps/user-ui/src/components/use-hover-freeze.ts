import {useRef, useState} from 'react';

/**
 * The order to show while the pointer may be over a list. Hovered: rows keep the order they had (with their latest
 * values), rows that left the list drop out at once and new ones are appended. Not hovered: the new order as given.
 */
export function freezeOrder<T>(prev: T[], next: T[], hovered: boolean, key: (item: T) => string): T[] {
  if (!hovered) return next;
  const byKey = new Map(next.map(item => [key(item), item] as const));
  const kept = prev.flatMap(item => { const latest = byKey.get(key(item)); return latest ? [latest] : []; });
  const keptKeys = new Set(kept.map(key));
  return [...kept, ...next.filter(item => !keptKeys.has(key(item)))];
}

/**
 * freezeOrder for a list that can answer different questions (`scope`: a filter, a query, a sort). The order holds only
 * while hovered over the same question; a new one is answered at once, even under the pointer.
 */
export function heldOrder<T>(shown: {items: T[]; scope: string}, next: T[], hovered: boolean, scope: string, key: (item: T) => string): T[] {
  return freezeOrder(shown.items, next, hovered && shown.scope === scope, key);
}

export type HoverBind = {onPointerEnter(): void; onPointerMove(): void; onPointerLeave(): void};

/** Whether the pointer is over the element `bind` is spread on. A move also counts as entering: a dialog that closes under
 * the pointer leaves no enter event behind it. */
export function useHovered(): [boolean, HoverBind] {
  const [hovered, setHovered] = useState(false);
  return [hovered, {onPointerEnter: () => setHovered(true), onPointerMove: () => setHovered(true), onPointerLeave: () => setHovered(false)}];
}

/**
 * Holds a list's order while the pointer is over the element `bind` is spread on, so rows never move under the cursor.
 * `scope` names what the list shows (see heldOrder); leave it out for a list that only ever shows one thing.
 */
export function useHoverFreeze<T>(value: T[], key: (item: T) => string, scope = ''): {items: T[]; bind: HoverBind} {
  const [hovered, bind] = useHovered();
  const shown = useRef({items: value, scope});
  const items = heldOrder(shown.current, value, hovered, scope, key);
  // Idempotent for a given value and hover state, so a repeated render (StrictMode) shows the same order.
  shown.current = {items, scope};
  return {items, bind};
}
