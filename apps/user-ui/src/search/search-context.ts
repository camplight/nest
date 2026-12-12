// The one Ctrl K palette belongs to App. A page with its own things to find (the canvas) registers them here while it
// is mounted, and its own Search button opens the palette through it.
import {createContext} from 'react';
import type {SearchItem} from '../canvas/search';

export type CanvasSearchSource = {
  /** Read when the palette renders, so the canvas's latest board is searched without re-rendering App on every change. */
  items(): SearchItem[];
  choose(item: SearchItem): void;
};
export type SearchSourceValue = {
  registerCanvasSource(source: CanvasSearchSource | null): void;
  openSearch(): void;
};

export const SearchSourceContext = createContext<SearchSourceValue>({registerCanvasSource: () => undefined, openSearch: () => undefined});
