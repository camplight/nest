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
 * Holds a list's order while the pointer is over the element `bind` is spread on, so rows never move under the cursor.
 * A move also counts as entering: a dialog that closes under the pointer leaves no enter event behind it.
 */
export function useHoverFreeze<T>(value: T[], key: (item: T) => string): {items: T[]; bind: {onPointerEnter(): void; onPointerMove(): void; onPointerLeave(): void}} {
  const [hovered, setHovered] = useState(false);
  const shown = useRef<T[]>(value);
  const items = freezeOrder(shown.current, value, hovered, key);
  // Idempotent for a given value and hover state, so a repeated render (StrictMode) shows the same order.
  shown.current = items;
  return {items, bind: {onPointerEnter: () => setHovered(true), onPointerMove: () => setHovered(true), onPointerLeave: () => setHovered(false)}};
}
