import type { OnboardingApp } from "@nest/schemas";
import { apiJson } from "../api";
import { appStates, type AppStates, type ConnectionRow, type GrantRow } from "./connect-state";

type Api = typeof apiJson;

async function allPages<T>(api: Api, path: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  // A bounded walk: the catalogue starts with what can be connected, so a few pages cover it.
  for (let page = 0; page < 20; page++) {
    const separator = path.includes("?") ? "&" : "?";
    const result: { items: T[]; nextCursor: string | null } = await api(path + (cursor ? `${separator}cursor=${encodeURIComponent(cursor)}` : ""));
    items.push(...result.items);
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return items;
}

/** The member's connections and this agent's grants, read into each app's state (steps 2 and 3). */
export async function loadAppStates(apps: OnboardingApp[], agentName: string, api: Api = apiJson): Promise<AppStates> {
  const [toolkits, connections, grants] = await Promise.all([
    allPages<{ slug: string; connectable: boolean }>(api, "/api/integrations/toolkits"),
    allPages<ConnectionRow>(api, "/api/integrations/connections"),
    api<GrantRow[]>(`/api/integrations/agents/${encodeURIComponent(agentName)}/grants`),
  ]);
  const connectable = new Set(toolkits.filter(kit => kit.connectable).map(kit => kit.slug));
  return appStates(apps, connections, grants, connectable);
}
