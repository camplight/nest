import {
  ONBOARDING_APPS,
  fallbackOnboardingApp,
  type OnboardingApp,
} from "@nest/schemas";
import type { ConnectionProvider } from "./integrations/provider";

export type OnboardingCatalogue = {
  /** The configured toolkit slugs (auth config keys), in key order. */
  ids: string[];
  /** One card per toolkit; a fallback that cannot be resolved right now is left out. */
  list(): Promise<OnboardingApp[]>;
  /**
   * The toolkit's tools the provider tags `readOnlyHint`, cached per toolkit for ten minutes and shared by concurrent
   * calls. Rejects when there is no provider or the provider fails (a failure is not cached).
   */
  readOnlyTools(toolkit: string): Promise<string[]>;
};

const NO_READ_TOOLS_MS = 10 * 60 * 1000;
const READ_TOOLS_CACHE_MS = 10 * 60 * 1000;

/**
 * The connect step's apps: curated catalogue entries for known toolkits, and for any other configured
 * toolkit a read-only fallback built from the provider. Resolved fallbacks are cached, as is a toolkit
 * with no read-only tools (for ten minutes); provider failures are not, so the next call retries.
 * Concurrent calls share one resolution per toolkit.
 */
export function createOnboardingCatalogue({
  toolkits,
  provider,
  maxToolPages = 10,
  now = Date.now,
}: {
  toolkits: string[];
  provider?: Pick<ConnectionProvider, "apps" | "tools">;
  maxToolPages?: number;
  now?: () => number;
}): OnboardingCatalogue {
  const curated = new Map(ONBOARDING_APPS.map((app) => [app.id, app]));
  const fallbacks = new Map<string, OnboardingApp>();
  const noReadTools = new Map<string, number>();
  const inFlight = new Map<string, Promise<void>>();
  let known: Promise<Map<string, string>> | undefined;

  async function names(): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    let cursor: string | undefined;
    for (let page = 0; page < maxToolPages; page++) {
      const result = await provider!.apps("", cursor);
      for (const item of result.items) found.set(item.slug, item.name);
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    return found;
  }

  async function knownNames(): Promise<Map<string, string>> {
    known ??= names();
    try {
      return await known;
    } catch (error) {
      known = undefined;
      throw error;
    }
  }

  const readCache = new Map<string, { until: number; tools: Promise<string[]> }>();
  /** The read-only tools of a toolkit, from the cache while fresh; a failed lookup leaves the cache. */
  function readOnlyTools(slug: string): Promise<string[]> {
    if (!provider) return Promise.reject(Error("No connection provider"));
    const hit = readCache.get(slug);
    if (hit && hit.until > now()) return hit.tools;
    const tools = fetchReadTools(slug);
    readCache.set(slug, { until: now() + READ_TOOLS_CACHE_MS, tools });
    tools.catch(() => {
      if (readCache.get(slug)?.tools === tools) readCache.delete(slug);
    });
    return tools;
  }

  async function fetchReadTools(slug: string): Promise<string[]> {
    const tools = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < maxToolPages; page++) {
      const result = await provider!.tools(slug, "", cursor);
      for (const tool of result.items)
        if (tool.tags.includes("readOnlyHint")) tools.add(tool.slug);
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    return [...tools];
  }

  async function resolveOne(slug: string): Promise<void> {
    try {
      const tools = await readOnlyTools(slug);
      if (!tools.length) {
        noReadTools.set(slug, now() + NO_READ_TOOLS_MS);
        return;
      }
      const names = await knownNames();
      fallbacks.set(slug, fallbackOnboardingApp(slug, names.get(slug) ?? slug, tools));
    } catch (error) {
      console.warn("Onboarding app card unavailable:", slug, error instanceof Error ? error.name : "Error");
    }
  }

  function resolve(slug: string): Promise<void> {
    let pending = inFlight.get(slug);
    if (!pending) {
      pending = resolveOne(slug).finally(() => inFlight.delete(slug));
      inFlight.set(slug, pending);
    }
    return pending;
  }

  return {
    ids: toolkits,
    readOnlyTools,
    async list() {
      if (provider) {
        const at = now();
        await Promise.all(
          toolkits
            .filter((slug) => !curated.has(slug) && !fallbacks.has(slug) && (noReadTools.get(slug) ?? 0) <= at)
            .map(resolve),
        );
      }
      return toolkits.flatMap((slug) => {
        const card = curated.get(slug) ?? fallbacks.get(slug);
        return card ? [card] : [];
      });
    },
  };
}
