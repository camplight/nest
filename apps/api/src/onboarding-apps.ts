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

/**
 * The connect step's apps: curated catalogue entries for known toolkits, and for any other configured
 * toolkit a read-only fallback built from the provider. Resolved fallbacks are cached; failed ones retry
 * on the next call.
 */
export function createOnboardingCatalogue({
  toolkits,
  provider,
  maxToolPages = 10,
}: {
  toolkits: string[];
  provider?: Pick<ConnectionProvider, "apps" | "tools">;
  maxToolPages?: number;
}): OnboardingCatalogue {
  const curated = new Map(ONBOARDING_APPS.map((app) => [app.id, app]));
  const fallbacks = new Map<string, OnboardingApp>();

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

  async function resolve(slugs: string[]): Promise<void> {
    if (!provider) return;
    let known: Map<string, string> | undefined;
    await Promise.all(
      slugs.map(async (slug) => {
        try {
          const tools = await readTools(slug);
          if (!tools.length) return;
          known ??= await names();
          fallbacks.set(slug, fallbackOnboardingApp(slug, known.get(slug) ?? slug, tools));
        } catch (error) {
          console.warn("Onboarding app card unavailable:", slug, error instanceof Error ? error.name : "Error");
        }
      }),
    );
  }

  return {
    ids: toolkits,
    async list() {
      await resolve(toolkits.filter((slug) => !curated.has(slug) && !fallbacks.has(slug)));
      return toolkits.flatMap((slug) => {
        const card = curated.get(slug) ?? fallbacks.get(slug);
        return card ? [card] : [];
      });
    },
  };
}
