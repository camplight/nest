import { describe, expect, it } from "vitest";
import { channelVisibleToUserUi } from "./channel-labels";
import type { Channel } from "./types";

const mine = (changes: Partial<Channel> = {}): Channel => ({
  id: "c1", name: "First look with Robin-Agent", visibility: "PRIVATE", ownerHumanId: "u1",
  participants: [{ subscriberType: "HUMAN", subscriberId: "robin@example.com" }, { subscriberType: "AGENT", subscriberId: "Robin-Agent" }],
  ...changes,
});
const visible = (channel: Channel) => channelVisibleToUserUi(channel, "u1", "robin@example.com", new Set());

describe("channelVisibleToUserUi", () => {
  it("hides the first-look working chat from the member's chat lists", () => {
    expect(visible(mine())).toBe(true);
    expect(visible(mine({ metadata: { nestFirstLook: "setup-1" } }))).toBe(false);
  });

  it("keeps the agent's main chat and the finding chats", () => {
    expect(visible(mine({ metadata: { nestPersonalAgent: "setup-1" } }))).toBe(true);
    expect(visible(mine({ metadata: { nestFirstLookFinding: "setup-1:trello" } }))).toBe(true);
    expect(visible(mine({ metadata: null }))).toBe(true);
  });
});
