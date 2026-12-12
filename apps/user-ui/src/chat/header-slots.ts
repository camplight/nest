// Where a chat's header controls go when a host lays out its own header (the canvas chat sheet, the mock's `.ch-head`).
// Without a provider the thread keeps its own row above the messages.
import {createContext} from 'react';

export type ChatHeaderSlots = {
  /** Icon-sized actions on the title row (Huddle). */
  actions: HTMLElement | null;
  /** The host's More menu (Sharing, Export chat). */
  more: HTMLElement | null;
  /** A passive window's header: Filter makes the window active and opens the filter there, instead of its own. */
  filter?: () => void;
};
export const ChatHeaderSlotsContext = createContext<ChatHeaderSlots | null>(null);

/**
 * Where a host with a Setup line (the canvas chat's `.cfg`, the mock's cfgBlock) puts "Apps here": its body in Setup's
 * body (the mock's appbar) and a short chip in Setup's summary. The Setup line registers both elements; the thread
 * portals into them. Without a provider (or while the host shows no Setup line) the thread keeps "Apps here" above
 * the messages. `null` elements: the Setup line has not mounted them yet, so nothing shows for that moment.
 */
export type ChatSetupSlots = {
  apps: HTMLElement | null;
  chip: HTMLElement | null;
  setApps(element: HTMLElement | null): void;
  setChip(element: HTMLElement | null): void;
};
export const ChatSetupSlotsContext = createContext<ChatSetupSlots | null>(null);
