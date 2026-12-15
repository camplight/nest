import { z } from "zod";
import type { OnboardingAppId } from "./onboarding-apps";
export const AgentCharacterSchema = z.enum([
  "puff",
  "moss",
  "muff",
  "pom",
  "pip",
]);
export type AgentCharacter = z.infer<typeof AgentCharacterSchema>;
export const AgentPresetColorSchema = z.enum([
  "lime",
  "sky",
  "coral",
  "violet",
  "sun",
  "pearl",
]);
export type AgentPresetColor = z.infer<typeof AgentPresetColorSchema>;
/** A preset id or a custom `#rrggbb` hex (normalised to lowercase). */
export const AgentColorSchema = z.union([
  AgentPresetColorSchema,
  z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .transform((hex) => hex.toLowerCase() as `#${string}`),
]);
export type AgentColor = AgentPresetColor | `#${string}`;
export const AGENT_COLORS: readonly {
  id: AgentPresetColor;
  hex: string;
  label: string;
}[] = [
  { id: "lime", hex: "#91d767", label: "Leaf green" },
  { id: "sky", hex: "#59b6e8", label: "Sky blue" },
  { id: "coral", hex: "#ff7354", label: "Warm coral" },
  { id: "violet", hex: "#a98af5", label: "Violet" },
  { id: "sun", hex: "#e4ef5a", label: "Sun yellow" },
  { id: "pearl", hex: "#e5ebe8", label: "Pearl" },
];
/** Each mascot's default colour, so new agents start visually distinct. */
export const MASCOT_DEFAULT_COLORS: Record<AgentCharacter, AgentPresetColor> = {
  puff: "lime",
  moss: "sky",
  muff: "coral",
  pom: "violet",
  pip: "sun",
};
export const isCustomColor = (color: AgentColor): color is `#${string}` =>
  color.startsWith("#");
export const agentColorHex = (color: AgentColor): string =>
  isCustomColor(color)
    ? color
    : (AGENT_COLORS.find((c) => c.id === color)?.hex ?? color);
/** Engine icon string: the character, plus `:colour` when one is chosen. */
export const agentIcon = (
  character: AgentCharacter,
  color: AgentColor | null,
): string => (color ? `${character}:${color}` : character);
export const parseAgentIcon = (
  icon: string | null | undefined,
): { character: AgentCharacter; color: AgentColor | null } | null => {
  if (!icon) return null;
  const [rawCharacter, rawColor, ...rest] = icon.split(":");
  if (rest.length) return null;
  const character = AgentCharacterSchema.safeParse(rawCharacter);
  if (!character.success) return null;
  if (rawColor === undefined) return { character: character.data, color: null };
  const color = AgentColorSchema.safeParse(rawColor);
  return color.success
    ? { character: character.data, color: color.data }
    : null;
};
export const OnboardingStepSchema = z.enum([
  "personalise",
  "connect",
  "first-look",
  "done",
]);
export type OnboardingStep = z.infer<typeof OnboardingStepSchema>;
export const PersonalAgentSchema = z
  .object({
    name: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z][A-Za-z0-9_-]{2,47}$/,
        "Use 3–48 letters, numbers, underscores or hyphens.",
      ),
    character: AgentCharacterSchema.default("puff"),
    /** Optional: without one (the legacy setup form) the agent keeps the plain mascot icon. */
    color: AgentColorSchema.optional(),
    brief: z.string().trim().max(2000).default(""),
  })
  .strict();
export type PersonalAgentInput = z.infer<typeof PersonalAgentSchema>;
export type PersonalAgentSetup = {
  id: string;
  name: string;
  character: AgentCharacter;
  color: AgentColor | null;
  brief: string;
  agentId: string | null;
  channelId: string | null;
  completedAt: number | null;
};
export type OnboardingState = {
  setup: PersonalAgentSetup | null;
  provisioningAvailable: boolean;
  connectionsAvailable: boolean;
  suggestedName: string;
  runtimeState: string | null;
  problem: string | null;
  /** `null` means the instance has the flow off. `eligible`: full-screen takeover for new members; `offerFinish`: "Finish setup" button for existing members. Never both true. */
  flow: {
    eligible: boolean;
    offerFinish: boolean;
    step: OnboardingStep;
    apps: OnboardingAppId[];
  } | null;
};

/** Product setup mapping and the first-day flow; runtime checks only while an unfinished member has no personal agent. */
export type OnboardingSummary = Pick<OnboardingState, "setup" | "flow">;

/**
 * The answer to asking for one app's first look: that app's own hidden working chat and the request message in it.
 * `channelId` is null once the look is done and its working chat deleted.
 */
export type LookRequestResponse = { channelId: string | null; requestId: string };

/** One stored per-app look request (product_onboarding_looks). */
export type OnboardingLook = {
  app: string;
  /** Empty until the request is posted into the app's working chat. */
  requestId: string;
  requestedAt: number;
  /** The app's own hidden working chat; null once the look is done and the chat deleted. */
  channelId: string | null;
  chatChannelId: string | null;
  openerPostedAt: number | null;
};

/** The answer to finishing onboarding: the starter canvas (null when the canvas is off), the main chat and the finding chats. */
export type StarterCanvas = { canvasId: string | null; mainChannelId: string; chatIds: string[] };

/** The member's first name: the first word of their username (before any `@`), capitalised; empty without one. */
export function memberFirstName(username: string): string {
  const first = (username.split("@")[0] ?? "").split(/[\s._+-]/)[0]?.slice(0, 100) ?? "";
  return first ? `${first.charAt(0).toUpperCase()}${first.slice(1)}` : "";
}

/** The starter canvas's name: `<first name>'s canvas`; `My canvas` without one. */
export function starterCanvasName(username: string): string {
  const first = memberFirstName(username);
  return first ? `${first}'s canvas` : "My canvas";
}
