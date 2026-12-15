import { describe, expect, it } from "vitest";
import { channelDisplayName, channelLabel, channelVisibleToUserUi, personalChatAgentName } from "./channel-labels";
import type { Channel } from "./types";

const mine = (changes: Partial<Channel> = {}): Channel => ({
  id: "c1", name: "First look at Trello with Robin-Agent", visibility: "PRIVATE", ownerHumanId: "u1",
  participants: [{ subscriberType: "HUMAN", subscriberId: "robin@example.com" }, { subscriberType: "AGENT", subscriberId: "Robin-Agent" }],
  ...changes,
});
const visible = (channel: Channel) => channelVisibleToUserUi(channel, "u1", "robin@example.com", new Set());

describe("channelVisibleToUserUi", () => {
  it("hides each app's first-look working chat from the member's chat lists", () => {
    expect(visible(mine())).toBe(true);
    expect(visible(mine({ metadata: { nestFirstLook: "setup-1", app: "trello" } }))).toBe(false);
    expect(visible(mine({ id: "c2", name: "First look at Gmail with Robin-Agent", metadata: { nestFirstLook: "setup-1", app: "gmail" } }))).toBe(false);
    // A working chat from before per-app chats, without `app`, stays hidden too.
    expect(visible(mine({ metadata: { nestFirstLook: "setup-1" } }))).toBe(false);
  });

  it("keeps the agent's main chat and the finding chats", () => {
    expect(visible(mine({ metadata: { nestPersonalAgent: "setup-1" } }))).toBe(true);
    expect(visible(mine({ metadata: { nestFirstLookFinding: "setup-1:trello" } }))).toBe(true);
    expect(visible(mine({ metadata: null }))).toBe(true);
  });
});

describe("personal agent chat label", () => {
  const personal = (changes: Partial<Channel> = {}) => mine({ name: "nest-personal-3f2a", metadata: { nestPersonalAgent: "setup-1" }, ...changes });
  it("shows the agent's name without a hash prefix", () => {
    expect(channelDisplayName(personal(), "robin@example.com")).toBe("Robin-Agent");
    expect(channelLabel(personal(), "robin@example.com")).toBe("Robin-Agent");
  });
  it("names the member's own agent when another agent joined the chat", () => {
    // The engine lists participants by type then name, so another agent can come first.
    const joined = personal({ participants: [
      { subscriberType: "AGENT", subscriberId: "Alpha-Helper" },
      { subscriberType: "AGENT", subscriberId: "Robin-Agent" },
      { subscriberType: "HUMAN", subscriberId: "robin@example.com" },
    ] });
    expect(personalChatAgentName(joined, "Robin-Agent")).toBe("Robin-Agent");
    expect(channelLabel(joined, "robin@example.com", "Robin-Agent")).toBe("Robin-Agent");
    expect(channelDisplayName(joined, "robin@example.com", "Robin-Agent")).toBe("Robin-Agent");
    // Without the setup's name (or when that agent isn't in the chat), the first agent stands in.
    expect(personalChatAgentName(joined)).toBe("Alpha-Helper");
    expect(personalChatAgentName(joined, "Someone-Else")).toBe("Alpha-Helper");
  });
  it("falls back to the raw name without an agent participant", () => {
    const bare = personal({ participants: [{ subscriberType: "HUMAN", subscriberId: "robin@example.com" }] });
    expect(channelDisplayName(bare, "robin@example.com")).toBe("nest-personal-3f2a");
    expect(channelLabel(bare, "robin@example.com")).toBe("# nest-personal-3f2a");
    expect(channelLabel(mine({ name: "plain" }), "robin@example.com")).toBe("# plain");
  });
});
