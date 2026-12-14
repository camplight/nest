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
};

const NO_READ_TOOLS_MS = 10 * 60 * 1000;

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

  async function readTools(slug: string): Promise<string[]> {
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
      const tools = await readTools(slug);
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
