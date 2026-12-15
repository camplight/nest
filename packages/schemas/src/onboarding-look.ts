import type { OnboardingApp } from "./onboarding-apps";

export type LookFinding = {
  app: string;
  headline: string;
  detail: string;
  chat: { title: string; opener: string } | null;
};

const CAPS = { headline: 120, detail: 300, title: 60, opener: 600 } as const;

/**
 * The member's live connection for a look's app and the tools granted on it, so the request can name the way in.
 * `readOnly` when `tools` holds only the granted tools known to be read-only; otherwise every granted tool.
 */
export type LookAccess = { connectionId: string; tools: string[]; readOnly?: boolean };

/** Granted tools a request lists before "and N more", to keep it compact. */
const LISTED_TOOLS = 25;

/**
 * The per-app "first look" request sent to the member's agent. One app, one small JSON answer. With `access`, it names
 * the `nest-connections` skill's `execute` command (run by full path with node, as the skill says), the connection id
 * and the granted (read) tools, so the agent goes straight to the app instead of finding its way in; without it (or
 * without granted tools), the plain request.
 */
export const firstLookRequest = (app: OnboardingApp, access?: LookAccess | null): string => {
  const tools = access?.tools ?? [];
  const listed = tools.slice(0, LISTED_TOOLS).join(", ") + (tools.length > LISTED_TOOLS ? `, and ${tools.length - LISTED_TOOLS} more` : "");
  return [
    `First look at ${app.name} (app id: ${app.id}). Use read tools only, and make one or two read calls: just enough to see what needs the member soon.`,
    ...(access && tools.length ? [
      `Run the nest-connections skill's helper directly by its full path: \`node SKILL_DIR/scripts/connections.mjs execute ${access.connectionId} TOOL < args.json\`, where SKILL_DIR is the nest-connections skill's directory; do not \`cd\` into it.`,
      access.readOnly ? `Granted ${app.name} read tools: ${listed}.` : `Granted ${app.name} tools: ${listed}. Pick read actions only.`,
      "Skip `list`, `schema` and any other app skill unless an `execute` call fails on its arguments. Stop after two calls, then answer.",
    ] : []),
    "Do not send, post, create, move or change anything.",
    "Reply with only this JSON object, no greeting or other message:",
    `{"app":"${app.id}","headline":"<one line, what matters now>","detail":"<a sentence or two>","chat":{"title":"<short chat title>","opener":"<first message of a new chat>"}}`,
    `When nothing needs the member, set "chat" to null and "headline" to "Nothing urgent".`,
    `The agent will see only the "chat.opener" line in the new chat, so it must name the specific item and what needs doing.`,
  ].join("\n");
};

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

// C0 and C1 controls, and the bidi marks, embeddings, overrides and isolates that could reorder a chat title on screen.
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/**
 * An agent string as one clean line: whitespace runs (newlines too) become one space, control and bidi characters go,
 * and over `cap` it is cut on a word boundary (or mid-word for one long word) with "…", never inside a surrogate pair.
 */
const str = (value: unknown, cap: number): string => {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").replace(CONTROL_OR_BIDI, "").replace(/ {2,}/g, " ").trim();
  if (text.length <= cap) return text;
  let end = cap - 1;
  if (isHighSurrogate(text.charCodeAt(end - 1))) end--;
  const space = text.lastIndexOf(" ", end);
  if (space > cap / 2) end = space;
  return `${text.slice(0, end).trimEnd()}…`;
};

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

/**
 * The findings in one text. An app's own top-level object wins over any for the same app inside an envelope
 * (`payload.text`/`text`) in that text, since an envelope may be the agent quoting something else.
 */
const collect = (text: string, appIds: string[], depth = 0): Record<string, LookFinding> => {
  const own: Record<string, LookFinding> = {};
  const enveloped: Record<string, LookFinding> = {};
  for (const value of jsonObjects(text)) {
    if (!value || typeof value !== "object") continue;
    const o = value as { app?: unknown; text?: unknown; payload?: { text?: unknown } };
    if (o.app === undefined) {
      const inner = typeof o.payload?.text === "string" ? o.payload.text : typeof o.text === "string" ? o.text : null;
      if (inner && depth < 3) Object.assign(enveloped, collect(inner, appIds, depth + 1));
      continue;
    }
    const finding = asFinding(value, appIds);
    if (finding) own[finding.app] = finding;
  }
  return { ...enveloped, ...own };
};

/** Findings by app from agent message texts (oldest first); the newest valid object per app wins. */
export const parseLookFindings = (texts: string[], appIds: string[]): Record<string, LookFinding> => {
  const found: Record<string, LookFinding> = {};
  for (const text of texts) Object.assign(found, collect(text, appIds));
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
