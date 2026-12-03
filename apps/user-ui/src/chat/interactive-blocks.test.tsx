import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { EventRow } from "../types";
import { JsonRenderBlock } from "./JsonRenderBlock";
import { hasJsonRenderBlock, splitJsonRenderMarkdown } from "./json-render-markdown";
import { OrgopsSecretInput } from "./OrgopsSecretInput";
import { hasSecretInputBlock, splitSecretInputMarkdown } from "./secret-input-markdown";
import { buildTimeline } from "./timeline";

describe("secret-input-markdown", () => {
  it("parses paired and self-closing tags while preserving surrounding prose", () => {
    const text = [
      "Add the credential below:",
      `<orgops-secret-input package="linode" key="LINODE_CLI_TOKEN" label="Set Linode API token" submit-label="Save Linode token" description="Stored directly via secrets API."></orgops-secret-input>`,
      "Then I can verify access.",
    ].join("\n\n");

    expect(hasSecretInputBlock(text)).toBe(true);
    const parts = splitSecretInputMarkdown(text);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toEqual({ kind: "markdown", text: "Add the credential below:\n\n" });
    expect(parts[1]).toEqual({
      kind: "secret-input",
      spec: {
        packageId: "linode",
        key: "LINODE_CLI_TOKEN",
        label: "Set Linode API token",
        submitLabel: "Save Linode token",
        description: "Stored directly via secrets API.",
        scopeType: "",
        scopeId: "",
      },
    });
    expect(parts[2]).toEqual({ kind: "markdown", text: "\n\nThen I can verify access." });

    const selfClosing = splitSecretInputMarkdown(`<orgops-secret-input key="API_KEY" scope-type="public" />`);
    expect(selfClosing).toEqual([
      {
        kind: "secret-input",
        spec: {
          packageId: "",
          key: "API_KEY",
          label: "",
          submitLabel: "",
          description: "",
          scopeType: "public",
          scopeId: "",
        },
      },
    ]);
  });

  it("ignores tags inside fenced code blocks", () => {
    const text = "Example:\n```html\n<orgops-secret-input key=\"DEMO_KEY\" />\n```";
    expect(hasSecretInputBlock(text)).toBe(false);
    expect(splitSecretInputMarkdown(text)).toEqual([{ kind: "markdown", text }]);
  });
});

describe("json-render-markdown", () => {
  it("splits fenced json-render blocks and leaves ordinary json fences intact", () => {
    const text = [
      "Intro",
      "```json\n{\"plain\": true}\n```",
      "```json-render\n{\"root\":\"p\",\"elements\":{\"p\":{\"type\":\"Page\"}}}\n```",
      "Outro",
    ].join("\n");

    expect(hasJsonRenderBlock(text)).toBe(true);
    const parts = splitJsonRenderMarkdown(text);
    expect(parts).toHaveLength(3);
    expect(parts[0]?.kind).toBe("markdown");
    expect(parts[1]).toEqual({
      kind: "json-render",
      specText: "{\"root\":\"p\",\"elements\":{\"p\":{\"type\":\"Page\"}}}",
    });
    expect(parts[2]).toEqual({ kind: "markdown", text: "\nOutro" });
  });
});

describe("OrgopsSecretInput", () => {
  it("renders password input, agent-private scope badge, and submit label", () => {
    const html = renderToStaticMarkup(
      <OrgopsSecretInput
        agentName="NestSystem"
        spec={{
          packageId: "linode",
          key: "LINODE_CLI_TOKEN",
          label: "Set Linode API token",
          submitLabel: "Save Linode token",
          description: "Sent directly to the secrets API.",
          scopeType: "",
          scopeId: "",
        }}
      />,
    );
    expect(html).toContain("Set Linode API token");
    expect(html).toContain("only NestSystem · LINODE_CLI_TOKEN");
    expect(html).toContain("Sent directly to the secrets API.");
    expect(html).toContain("Save Linode token");
    expect(html).toContain('type="password"');
  });

  it("renders explicit scope badge when scopeType is provided", () => {
    const html = renderToStaticMarkup(
      <OrgopsSecretInput
        agentName="NestSystem"
        spec={{
          packageId: "",
          key: "SHARED_KEY",
          label: "",
          submitLabel: "",
          description: "",
          scopeType: "public",
          scopeId: "",
        }}
      />,
    );
    expect(html).toContain("Set secret SHARED_KEY");
    expect(html).toContain("public/SHARED_KEY");
  });
});

describe("JsonRenderBlock", () => {
  it("renders interactive forms, charts, checklists, recommendations, and SecretInput", () => {
    const spec = JSON.stringify({
      root: "page",
      elements: {
        page: {
          type: "Page",
          title: "Setup",
          children: ["sec", "q1", "choices", "list", "rec", "bar", "line", "secret", "btn"],
        },
        sec: { type: "Section", title: "Step 1", description: "Configure options" },
        q1: { type: "Question", title: "Notes", placeholder: "Add notes" },
        choices: { type: "ChoiceList", title: "Region", options: ["eu-central", "us-east"] },
        list: { type: "Checklist", title: "Checks", items: ["Verify auth", "Run smoke test"] },
        rec: { type: "Recommendation", title: "Use private first", confidence: "high" },
        bar: { type: "BarGraph", title: "Runs", data: [{ label: "Mon", value: 4 }, { label: "Tue", value: 9 }] },
        line: { type: "LineGraph", title: "Trend", data: [2, 5, 8] },
        secret: { type: "SecretInput", key: "YOUTUBE_REFRESH_TOKEN", title: "YouTube token", submitLabel: "Store token" },
        btn: { type: "ActionButton", title: "Continue", action: { name: "continue" } },
      },
    });

    const html = renderToStaticMarkup(
      <JsonRenderBlock specText={spec} channelId="ch-1" username="alice" canPost agentName="NestSystem" />,
    );
    expect(html).toContain("json-render");
    expect(html).toContain("Setup");
    expect(html).toContain("Step 1");
    expect(html).toContain("Add notes");
    expect(html).toContain("eu-central");
    expect(html).toContain("Verify auth");
    expect(html).toContain("Use private first");
    expect(html).toContain("Recommendation · high");
    expect(html).toContain('aria-label="Runs"');
    expect(html).toContain('aria-label="Trend"');
    expect(html).toContain("only NestSystem · YOUTUBE_REFRESH_TOKEN");
    expect(html).toContain("Store token");
    expect(html).toContain("Continue");
  });

  it("renders a safe fallback when spec JSON is invalid", () => {
    const html = renderToStaticMarkup(
      <JsonRenderBlock specText="{invalid" channelId="ch-1" username="alice" canPost />,
    );
    expect(html).toContain("json-render preview failed");
    expect(html).toContain("{invalid");
  });
});

describe("timeline integration", () => {
  const msg = (id: string, payload: Record<string, unknown>, source = "agent:NestSystem"): EventRow => ({
    id,
    type: "message.created",
    source,
    channelId: "ch-1",
    createdAt: 1000,
    payload,
  });

  it("marks messages with secret-input or json-render as markdown and hides ui.json-render.action events", () => {
    const items = buildTimeline(
      [
        msg("1", { text: `Need key:\n<orgops-secret-input key="LINODE_CLI_TOKEN" />` }),
        msg("2", { eventType: "ui.json-render.action", text: "json-render action: continue" }, "human:alice"),
        msg("3", { text: "```json-render\n{\"root\":\"a\",\"elements\":{\"a\":{\"type\":\"Section\",\"title\":\"Hi\"}}}\n```" }),
      ],
      { currentUsername: "alice" },
    );

    expect(items.map((item) => item.id)).toEqual(["1", "3"]);
    expect(items[0]?.kind === "message" && items[0].markdown).toBe(true);
    expect(items[1]?.kind === "message" && items[1].markdown).toBe(true);
  });
});
