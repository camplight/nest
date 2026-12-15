import { describe, expect, it, vi } from "vitest";
import { createOnboardingCatalogue } from "./onboarding-apps";
import type { ToolPage } from "./integrations/provider";

const tool = (slug: string, tags: string[]) => ({ slug, name: slug, description: "", toolkit: "notion", inputParameters: {}, tags });
const stubProvider = (pages: ToolPage[] | (() => Promise<ToolPage>) = [{ items: [tool("NOTION_SEARCH", ["readOnlyHint"]), tool("NOTION_CREATE_PAGE", ["createHint"])], nextCursor: null }]) => {
  let call = 0;
  return {
    apps: vi.fn(async () => ({ items: [{ slug: "notion", name: "Notion", description: "", connectable: true }], nextCursor: null })),
    tools: vi.fn(async () => (typeof pages === "function" ? pages() : pages[Math.min(call++, pages.length - 1)])),
  };
};

describe("onboarding catalogue", () => {
  it("lists configured toolkits in key order", async () => {
    const catalogue = createOnboardingCatalogue({ toolkits: ["slack", "gmail"] });
    expect(catalogue.ids).toEqual(["slack", "gmail"]);
    expect((await catalogue.list()).map(a => a.id)).toEqual(["slack", "gmail"]);
  });
  it("builds a fallback card from the provider", async () => {
    const provider = stubProvider();
    const cards = await createOnboardingCatalogue({ toolkits: ["slack", "notion"], provider }).list();
    expect(cards.map(a => a.id)).toEqual(["slack", "notion"]);
    expect(cards[1].name).toBe("Notion");
    expect(cards[1].abilities).toEqual([{ id: "read", label: "Read Notion", chip: "reads Notion", tools: ["NOTION_SEARCH"] }]);
    expect(provider.tools).toHaveBeenCalledWith("notion", "", undefined);
  });
  it("uses the key as the name when the provider does not list the toolkit", async () => {
    const provider = { ...stubProvider(), apps: vi.fn(async () => ({ items: [], nextCursor: null })) };
    const [card] = await createOnboardingCatalogue({ toolkits: ["notion"], provider }).list();
    expect(card.name).toBe("notion");
  });
  it("leaves out a fallback card it cannot resolve and retries on the next call", async () => {
    const provider = stubProvider();
    provider.tools.mockRejectedValueOnce(new Error("down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const catalogue = createOnboardingCatalogue({ toolkits: ["slack", "notion"], provider });
      expect((await catalogue.list()).map(a => a.id)).toEqual(["slack"]);
      expect(warn).toHaveBeenCalledWith("Onboarding app card unavailable:", "notion", "Error");
      expect((await catalogue.list()).map(a => a.id)).toEqual(["slack", "notion"]);
    } finally {
      warn.mockRestore();
    }
  });
  it("leaves out a fallback card when the provider rejects with a non-Error", async () => {
    const provider = stubProvider();
    provider.tools.mockRejectedValueOnce(undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await createOnboardingCatalogue({ toolkits: ["slack", "notion"], provider }).list().then(l => l.map(a => a.id))).toEqual(["slack"]);
    } finally {
      warn.mockRestore();
    }
  });
  it("leaves out a fallback card with no read-only tools", async () => {
    const provider = stubProvider([{ items: [tool("NOTION_CREATE_PAGE", ["createHint"])], nextCursor: null }]);
    expect(await createOnboardingCatalogue({ toolkits: ["notion"], provider }).list()).toEqual([]);
  });
  it("leaves out a fallback card without a provider", async () => {
    expect(await createOnboardingCatalogue({ toolkits: ["notion"] }).list()).toEqual([]);
  });
  it("caches a resolved fallback", async () => {
    const provider = stubProvider();
    const catalogue = createOnboardingCatalogue({ toolkits: ["notion"], provider });
    await catalogue.list();
    await catalogue.list();
    expect(provider.tools).toHaveBeenCalledTimes(1);
  });
  it("does not re-walk a toolkit with no read-only tools within ten minutes", async () => {
    const provider = stubProvider([{ items: [tool("NOTION_CREATE_PAGE", ["createHint"])], nextCursor: null }]);
    let clock = 1_000;
    const catalogue = createOnboardingCatalogue({ toolkits: ["notion"], provider, now: () => clock });
    await catalogue.list();
    clock += 9 * 60 * 1000;
    expect(await catalogue.list()).toEqual([]);
    expect(provider.tools).toHaveBeenCalledTimes(1);
    clock += 2 * 60 * 1000;
    await catalogue.list();
    expect(provider.tools).toHaveBeenCalledTimes(2);
  });
  it("concurrent lists resolve a fallback once", async () => {
    const provider = stubProvider();
    const catalogue = createOnboardingCatalogue({ toolkits: ["notion"], provider });
    const [a, b] = await Promise.all([catalogue.list(), catalogue.list()]);
    expect(a.map(x => x.id)).toEqual(["notion"]);
    expect(b).toEqual(a);
    expect(provider.tools).toHaveBeenCalledTimes(1);
    expect(provider.apps).toHaveBeenCalledTimes(1);
  });
  it("answers a curated toolkit's read-only tools, cached for ten minutes", async () => {
    const provider = stubProvider([{ items: [tool("GMAIL_FETCH_EMAILS", ["readOnlyHint"]), tool("GMAIL_SEND_EMAIL", [])], nextCursor: null }]);
    let clock = 1_000;
    const catalogue = createOnboardingCatalogue({ toolkits: ["gmail"], provider, now: () => clock });
    const [a, b] = await Promise.all([catalogue.readOnlyTools("gmail"), catalogue.readOnlyTools("gmail")]);
    expect(a).toEqual(["GMAIL_FETCH_EMAILS"]);
    expect(b).toEqual(a);
    expect(provider.tools).toHaveBeenCalledTimes(1);
    clock += 11 * 60 * 1000;
    await catalogue.readOnlyTools("gmail");
    expect(provider.tools).toHaveBeenCalledTimes(2);
  });
  it("does not cache a failed read-only lookup, and rejects without a provider", async () => {
    const provider = stubProvider();
    provider.tools.mockRejectedValueOnce(new Error("down"));
    const catalogue = createOnboardingCatalogue({ toolkits: ["notion"], provider });
    await expect(catalogue.readOnlyTools("notion")).rejects.toThrow("down");
    expect(await catalogue.readOnlyTools("notion")).toEqual(["NOTION_SEARCH"]);
    await expect(createOnboardingCatalogue({ toolkits: ["gmail"] }).readOnlyTools("gmail")).rejects.toThrow();
  });
  it("walks no more than maxToolPages", async () => {
    const provider = stubProvider([{ items: [tool("NOTION_SEARCH", ["readOnlyHint"])], nextCursor: "more" }]);
    const [card] = await createOnboardingCatalogue({ toolkits: ["notion"], provider, maxToolPages: 3 }).list();
    expect(provider.tools).toHaveBeenCalledTimes(3);
    expect(card.abilities[0].tools).toEqual(["NOTION_SEARCH"]);
  });
});
