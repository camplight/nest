import type { OnboardingApp } from "./onboarding-apps";

export type LookFinding = {
  app: string;
  headline: string;
  detail: string;
  chat: { title: string; opener: string } | null;
};

const CAPS = { headline: 120, detail: 300, title: 60, opener: 600 } as const;

/** The per-app "first look" request sent to the member's agent. One app, one small JSON answer. */
export const firstLookRequest = (app: OnboardingApp): string => [
  `First look at ${app.name} (app id: ${app.id}). Use read tools only, and make one or two read calls: just enough to see what needs the member soon.`,
  "Reply with only this JSON object, no greeting or other message:",
  `{"app":"${app.id}","headline":"<one line, what matters now>","detail":"<a sentence or two>","chat":{"title":"<short chat title>","opener":"<first message of a new chat>"}}`,
  `When nothing needs the member, set "chat" to null and "headline" to "Nothing urgent".`,
  `The agent will see only the "chat.opener" line in the new chat, so it must name the specific item and what needs doing.`,
].join("\n");

/** Every parseable JSON object in `text`: bare, fenced or inside prose (brace-balanced scan that respects strings). */
const jsonObjects = (text: string): unknown[] => {
  const found: unknown[] = [];
  let i = text.indexOf("{");
  while (i !== -1) {
    let depth = 0;
    let inString = false;
    let end = -1;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inString) {
        if (c === "\\") j++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) { end = j; break; }
    }
    let parsed: unknown;
    let ok = false;
    if (end !== -1) {
      try { parsed = JSON.parse(text.slice(i, end + 1)); ok = true; } catch { /* not JSON */ }
    }
    if (ok) {
      found.push(parsed);
      i = text.indexOf("{", end + 1);
    } else i = text.indexOf("{", i + 1);
  }
  return found;
};

const str = (value: unknown, cap: number): string => (typeof value === "string" ? value.trim().slice(0, cap).trim() : "");

const asFinding = (value: unknown, appIds: string[]): LookFinding | null => {
  const o = value as { app?: unknown; headline?: unknown; detail?: unknown; chat?: unknown };
  if (typeof o.app !== "string" || !appIds.includes(o.app)) return null;
  const headline = str(o.headline, CAPS.headline);
  if (!headline) return null;
  const chat = o.chat && typeof o.chat === "object" ? (o.chat as { title?: unknown; opener?: unknown }) : null;
  const title = str(chat?.title, CAPS.title);
  const opener = str(chat?.opener, CAPS.opener);
  return { app: o.app, headline, detail: str(o.detail, CAPS.detail), chat: title && opener ? { title, opener } : null };
};

const collect = (text: string, appIds: string[], into: Record<string, LookFinding>, depth = 0): void => {
  for (const value of jsonObjects(text)) {
    if (!value || typeof value !== "object") continue;
    const o = value as { app?: unknown; text?: unknown; payload?: { text?: unknown } };
    if (o.app === undefined) {
      const inner = typeof o.payload?.text === "string" ? o.payload.text : typeof o.text === "string" ? o.text : null;
      if (inner && depth < 3) collect(inner, appIds, into, depth + 1);
      continue;
    }
    const finding = asFinding(value, appIds);
    if (finding) into[finding.app] = finding;
  }
};

/** Findings by app from agent message texts (oldest first); the newest valid object per app wins. */
export const parseLookFindings = (texts: string[], appIds: string[]): Record<string, LookFinding> => {
  const found: Record<string, LookFinding> = {};
  for (const text of texts) collect(text, appIds, found);
  return found;
};

export type LookEvent = { type: string; source: string; createdAt?: number; payload?: unknown };

/**
 * Whether the agent's turn for a look request has ended: `agent.turn.completed` or `agent.turn.failed`, except a
 * completion handed to a scheduled continuation. True when an ending names `requestId` as its `triggerEventId`, or
 * for an absorbed request: an ending after `requestedAt` whose trigger had an `agent.turn.started` before it.
 */
export const lookTurnEnded = (events: LookEvent[], agentName: string, requestId: string, requestedAt: number): boolean => {
  const source = `agent:${agentName}`;
  const payload = (event: LookEvent) => event.payload as { triggerEventId?: unknown; scheduledContinuation?: unknown } | undefined;
  const trigger = (event: LookEvent) => payload(event)?.triggerEventId;
  const mine = events.filter((event) => event.source === source);
  const ended = mine.filter((event) => event.type === "agent.turn.failed"
    || (event.type === "agent.turn.completed" && payload(event)?.scheduledContinuation !== true));
  if (ended.some((event) => trigger(event) === requestId)) return true;
  const runningBefore = new Set(mine.filter((event) => event.type === "agent.turn.started" && (event.createdAt ?? Infinity) < requestedAt).map(trigger));
  return ended.some((event) => (event.createdAt ?? 0) > requestedAt && runningBefore.has(trigger(event)));
};
