import { describe, expect, it } from "vitest";
import { ONBOARDING_APPS, fallbackOnboardingApp } from "@nest/schemas";
import { loadOnboardingApps } from "./onboarding-apps-loader";

type Api = NonNullable<Parameters<typeof loadOnboardingApps>[1]>;

describe("loadOnboardingApps", () => {
  it("returns the server's apps in order", async () => {
    const notion = fallbackOnboardingApp("notion", "Notion", ["NOTION_SEARCH"]);
    const slack = ONBOARDING_APPS.find(app => app.id === "slack")!;
    const paths: string[] = [];
    const api = (async (path: string) => { paths.push(path); return { apps: [notion, slack] }; }) as unknown as Api;
    expect(await loadOnboardingApps(["slack", "notion"], api)).toEqual([notion, slack]);
    expect(paths).toEqual(["/api/onboarding/apps"]);
  });

  it("uses the known catalogue apps when the app list cannot load", async () => {
    const api = (async () => { throw Error("offline"); }) as unknown as Api;
    const apps = await loadOnboardingApps(["slack", "notion", "gmail"], api);
    expect(apps.map(app => app.id)).toEqual(["slack", "gmail"]);
    expect(apps[0]).toBe(ONBOARDING_APPS.find(app => app.id === "slack"));
  });
});
