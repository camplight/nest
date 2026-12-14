import type { OnboardingApp, OnboardingAppId } from "./onboarding-apps";
import type { ScheduleRule } from "./schedules";

export const FIRST_LOOK_HEADING = "First look: what needs me in the next few days?";

/** The message that asks the agent for a quick first glance across the connected apps. The first line is FIRST_LOOK_HEADING. */
export function firstLookKickoff(apps: OnboardingApp[]): string {
  return [
    FIRST_LOOK_HEADING,
    "",
    "Take a quick first glance at the apps I just connected, using read tools only. Do not send, post, create, move or change anything.",
    "This is a glance, not a review: look for what needs me in the next few days.",
    "Budget: at most one or two read calls per app, no detail lookups, and no scripts that page through everything. Reply within about a minute.",
    "",
    "Apps to look at:",
    ...apps.map(app => `- ${app.id} (${app.name})`),
    "",
    "Reply in exactly this plain format, one block per app and nothing else:",
    "",
    "## <app id>",
    "<one-line headline>",
    "<one short sentence>",
    "",
    'Use the app id from the list above. When an app has nothing that needs me, make the headline "Nothing urgent".',
  ].join("\n");
}

export type OnboardingRoutineId = "morning-briefing" | "after-call" | "friday-wrap" | "decision-watch";
export type OnboardingRoutine = {
  id: OnboardingRoutineId;
  title: string;
  description: string;
  needs: { app: OnboardingAppId; ability: string }[];
  rule: ScheduleRule;
  /** The prompt body after the heading. */
  instructions: string;
};

export const ONBOARDING_ROUTINES: readonly OnboardingRoutine[] = [
  {
    id: "morning-briefing",
    title: "Morning briefing in Slack",
    description: "Every weekday at 9:00 in your own Slack DM: email waiting on you, cards due, yesterday's calls.",
    needs: [{ app: "google", ability: "read-mail" }, { app: "slack", ability: "post" }],
    rule: { kind: "weekdays", time: "09:00" },
    instructions: [
      "Send me a short morning briefing as a direct message in my own Slack DM, and nowhere else.",
      "Cover the email waiting on me, the cards that are due, and yesterday's calls.",
      "Only use the apps that are connected to me. If an app is not connected, leave that part out without mentioning it.",
      "Never promise or suggest meetings, and never schedule anything.",
      "Keep it to a few lines I can read in under a minute.",
    ].join("\n"),
  },
  {
    id: "after-call",
    title: "After every call",
    description: "Fathom action items go onto your Trello board.",
    needs: [{ app: "fathom", ability: "actions" }, { app: "trello", ability: "create" }],
    rule: { kind: "interval", mins: 60 },
    instructions: [
      "Look at the meetings that ended since your last run.",
      "For each one, pull out the action items that are mine and create a Trello card for each on my board.",
      "If no meetings ended since the last run, do nothing and say nothing.",
      "Do not create a card twice for the same action item.",
    ].join("\n"),
  },
  {
    id: "friday-wrap",
    title: "Friday wrap-up",
    description: "What you shipped and what slipped, drafted for your lead in our chat.",
    needs: [{ app: "trello", ability: "boards" }],
    rule: { kind: "weekly", days: [4], time: "16:00" },
    instructions: [
      "Draft my Friday wrap-up for my lead from my Trello boards: what I shipped this week and what slipped.",
      "Write the draft here in this chat only. Do not send it anywhere and do not post it to any other app.",
      "I will read it, edit it and send it myself.",
    ].join("\n"),
  },
  {
    id: "decision-watch",
    title: "Decision watch",
    description: "A ping before a Loomio poll closes.",
    needs: [{ app: "loomio", ability: "read" }],
    rule: { kind: "daily", time: "09:00" },
    instructions: [
      "Check my Loomio groups for polls that are still open.",
      "Post here in this chat only when a poll closes within the next 48 hours, naming the poll and when it closes.",
      "If no poll closes within 48 hours, post nothing.",
    ].join("\n"),
  },
];

export const routineHeading = (routine: OnboardingRoutine) => `Routine · ${routine.title}`;
export const routinePrompt = (routine: OnboardingRoutine) => `${routineHeading(routine)}\n\n${routine.instructions}`;

/** Which routine a schedule prompt belongs to (its first line), or null. */
export function routineOfPrompt(prompt: string): OnboardingRoutineId | null {
  const first = prompt.split("\n", 1)[0].trim();
  return ONBOARDING_ROUTINES.find(routine => routineHeading(routine) === first)?.id ?? null;
}
