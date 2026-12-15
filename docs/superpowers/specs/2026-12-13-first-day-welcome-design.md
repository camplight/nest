# First-day welcome and backdrop — design

Status: draft for approval, 2026-12-13. Builds on
`2026-12-12-first-day-onboarding-design.md` and `2026-12-12-first-day-onboarding-motion-design.md`.

## Intent

A first test with a brand-new member showed that the first-day flow felt ordinary. There were two problems: the flat grey page,
and no moment that marks arriving at Nest. The goal is for the first sign-in to feel warm and personal. Explaining what Nest is
for is a later improvement and not part of this change.

## Goals

- A living backdrop behind the whole first-day flow (all three steps, takeover and layer): soft, blurred colour glows
  that drift slowly ("A · Soft glow" in the mockups).
- A one-time welcome on a new member's first sign-in: "Hello, Manol." then "Welcome to Nest.", followed by step 1
  ("W1 · Greeting, then hand-over").

## Non-goals and anti-goals

- No explanation of Nest's purpose, no tour, no extra step to click through.
- No change to the sign-in page, the workspace, or the step contents and copy.
- No new stored state, migration or API call.
- Anti-goals: anything that slows a member down, motion that feels busy or
  stutters, a backdrop that makes text or cards harder to read, and a look that departs from the Nest UI.

## Approaches considered (how "first sign-in" is detected)

1. **Until the agent is created.** This one was picked. The welcome plays on the takeover whenever step 1 shows and the member's
   agent doesn't exist yet. There's no new state, and it works on any device. A reload before Continue replays it; that is
   rare and skippable.
2. **Remembered by the browser** (localStorage). It never repeats on one device but replays on another device. It adds code
   with no real gain.
3. **Stored on the server** (a "welcomed" mark). It is exactly once everywhere, but it needs a migration and an API call
   for a 2.5-second moment.

Revision (2026-12-13, after the first local test): the greeting no longer hands over by itself; it waits
for a **Let's begin →** button (the auto switch felt abrupt). This supersedes the timer and the click/key skip below.

## Design

### Backdrop

- `FirstDay` renders one decorative layer (`aria-hidden`, `pointer-events: none`) that is fixed behind the header and
  content, in both modes.
- The base stays `--nest-bg`. On it sit three large blurred glows: brand lime (`#91d767`) top-left, sun (`#e4ef5a`) small
  near the top centre, and the **agent's colour** bottom-right.
- Each glow drifts with transform only, on loops of about 14–18 s at different speeds, so the motion never visibly repeats.
- The animations live under `@media (prefers-reduced-motion: no-preference)`. Under reduced motion the glows stand still.
- Dark theme: same layout, with lower glow strength so the forest background stays dark and the text keeps its contrast.
  Light theme strength follows the mockup.
- The agent colour comes from the look picked on step 1 (step 1 reports each pick upward through a new
  `onLook` callback) and from `setup.color` on steps 2 and 3. A mascot without a chosen colour uses its default colour.
- When the colour changes, the old agent glow fades out while the new one fades in (opacity, about 400 ms) instead of
  animating `background-color`.
- Cards keep their opaque surfaces, so legibility relies on the existing tokens.

### Welcome

- **When:** `mode === "takeover"`, the flow opens on step 1, and `state.setup?.agentId` is empty. This is decided once,
  when the flow mounts, never again mid-flow. It never shows in the Finish setup or Connect your apps layer, or once the
  agent exists.
- **Copy:** "Hello, {name}." uses `greetingName(username)`, with "Welcome to Nest." under it. Without a usable name it
  shows "Hello." (builder's call: same timing).
- **Look:** the greeting is centred in the content area in large Unbounded (h1), with the sub-line in Inter `--nest-muted`.
  The header (brand, member, Sign out) stays visible and usable.
- **Sequence** (play once): "Hello," rises in, "{name}." follows about 250 ms later, and "Welcome to Nest." fades in at
  about 0.9 s. The greeting holds until about 2.6 s, then lifts away (translate up and fade, about 400 ms) while step 1 rises in
  with the existing step entrance. The total is about 3 s.
- **Skip:** any click, tap or key press (other than on the header's controls) jumps straight to the hand-over.
- **Reduced motion:** no rise or lift; the greeting fades in, holds for the same time, and crossfades to step 1.
- **Focus and screen readers:** the greeting's h1 takes focus when it appears. Step 1's heading takes focus when it
  arrives, as steps already do.

### Where the code goes

- `FirstDay.tsx` owns the welcome phase (`welcome` → `personalise`) and the backdrop.
- A pure predicate `showsWelcome(mode, state, startAt)` makes the "when" rule testable.
- `PersonaliseStep` gains an optional `onLook(look)` prop.
- The styles go in `first-day.css`.

### Verification

- Unit tests for `showsWelcome`: takeover with no agent shows it; an existing agent doesn't; layer mode doesn't;
  `startAt: "connect"` doesn't.
- A unit test that the backdrop's agent colour follows `onLook` and `setup.color`.
- Browser test (`tests/browser/first-day.ts`):
  - a new member sees the greeting with their name, then step 1 without pressing anything;
  - a click skips straight to step 1;
  - reduced motion still shows the greeting and reaches step 1;
  - Finish setup opens without the greeting;
  - the backdrop is present on all three steps.
- `docs/PERSONAL_AGENTS.md` (First-day onboarding and Motion) and `docs/SPEC.md` describe the welcome rule and the backdrop.

## Left to the builder

- Exact glow sizes, blur radius and opacities, within the mockup's look.
- Easing values, following the existing `first-day-motion.ts` curves.
- Whether the welcome is a `StepFrame`-like phase inside the existing `AnimatePresence` or its own presence wrapper,
  as long as the portrait's shared-layout move into step 1 isn't disturbed.
