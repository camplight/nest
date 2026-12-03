import { z } from "zod";

// Exact grants remain bounded, but full app catalogs routinely exceed 100 actions.
export const MAX_CONNECTION_ACTIONS = 2_000;
export const MAX_CONNECTION_GRANT_BYTES = 512_000;
export const MAX_CONNECTION_CATALOG_PAGES = 100;
export const integrationToolName = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
export const connectionLinkInput = z
  .object({ toolkit: integrationToolName })
  .strict();
export const connectionGrantInput = z
  .object({ tools: z.array(integrationToolName).max(MAX_CONNECTION_ACTIONS) })
  .strict();
export const connectionToolInput = z
  .object({
    connectionId: z.string().min(1).max(200),
    tool: integrationToolName,
  })
  .strict();
export const connectionExecuteInput = connectionToolInput
  .extend({ arguments: z.record(z.unknown()) })
  .strict();
export type ConnectionCapability = {
  configured: boolean;
  skillAvailable: boolean;
};
export type ConnectionSkillStatus = {
  enabled: boolean;
  expiresAt: number | null;
  /** Saved permissions on locally nonrevoked accounts; not provider availability. */
  grantedToolCount: number;
  /** Whether the enabled skill is configured for preloading on the next turn. */
  preloadConfigured: boolean;
};

/** App-access state after a grant save. The first save with tools turns it on. */
export type ConnectionAppAccess = {
  enabled: boolean;
  expiresAt: number | null;
  /** Present when this save tried to turn app access on: true on success. */
  autoEnabled?: boolean;
  /** Why turning app access on failed; the grant itself was saved. */
  error?: string;
};
export type ConnectionGrantSaveResult = { ok: true; appAccess?: ConnectionAppAccess };

/** A provider action's name for people: drops the app prefix and shouting case. Grants use the exact slug. */
export function friendlyActionName(name: string, slug: string, toolkit: string): string {
  const words = (name?.trim() || slug).replaceAll("_", " ").trim();
  const prefix = toolkit.replace(/[^a-z0-9]/gi, "");
  const first = words.split(" ")[0] ?? "";
  const title = first.replace(/[^a-z0-9]/gi, "").toLowerCase() === prefix.toLowerCase()
    ? words.slice(first.length).trim() : words;
  const friendly = title || words;
  return friendly === friendly.toUpperCase()
    ? friendly.toLowerCase().replace(/^./, char => char.toUpperCase()) : friendly;
}
