import { ONBOARDING_APPS, type OnboardingApp } from "@nest/schemas";
import { apiJson } from "../api";

/**
 * The connect step's cards: one per configured toolkit, in the server's order. When the list can't load, the
 * catalogue entries for the known `ids` (`flow.apps`) stand in, so connecting still works without the fallback cards.
 */
export async function loadOnboardingApps(ids: string[], api: typeof apiJson = apiJson): Promise<OnboardingApp[]> {
  try {
    const { apps } = await api<{ apps: OnboardingApp[] }>("/api/onboarding/apps");
    if (!Array.isArray(apps)) throw new TypeError("Onboarding app list missing");
    return apps;
  } catch (error) {
    console.warn("Onboarding app list unavailable:", error instanceof Error ? error.name : "Error");
    return ids.flatMap(id => ONBOARDING_APPS.filter(app => app.id === id));
  }
}
