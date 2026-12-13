# First-Day Welcome and Backdrop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the first-day flow a living soft-glow backdrop that follows the agent's colour, and a one-time "Hello, {name}. Welcome to Nest." greeting before step 1 on a new member's first sign-in.

**Architecture:** `FirstDay.tsx` gains a decorative backdrop layer, fed by a colour that step 1 reports upward through a new `onLook` prop (steps 2 and 3 use the saved setup). The welcome is a phase in front of step 1 inside the existing `AnimatePresence`. It is decided once on mount by a pure predicate, hands over on a timer, and can be skipped by any click or key outside the header.

**Tech Stack:** React 18, `motion/react` (AnimatePresence, MotionConfig `reducedMotion="user"`), plain CSS in `first-day.css`, Vitest + `react-dom/server`, Playwright browser script `tests/browser/first-day.ts`.

**Spec:** `docs/superpowers/specs/2026-12-13-first-day-welcome-design.md`

## Global Constraints

- Never edit `vendor/orgops`. Use npm, not pnpm. No AI attribution trailers in commits. Conventional commits.
- No new stored state, migration or API call.
- Animate only `transform` and `opacity`. Every CSS animation sits under `@media (prefers-reduced-motion: no-preference)`; Motion animations rely on the existing `MotionConfig reducedMotion="user"` in `FirstDay`.
- Glow colours: brand lime `#91d767`, sun `#e4ef5a`, and the agent's colour via `agentColorHex`. Base stays `var(--nest-bg)`.
- Dark theme selector is `:root[data-theme="dark"]` (brand.css sets the tokens only under it).
- Welcome copy, exactly: `Hello, {name}.` (name = `greetingName(username)` from `PersonaliseStep.tsx`), or `Hello.` when that is empty; sub-line `Welcome to Nest.`
- Welcome timing: first word at 0.1 s, second word at 0.35 s, sub-line at 0.9 s, hand-over at 2600 ms, lift-away exit 0.4 s with `EASE_OUT`.
- The welcome shows only when `mode === "takeover"`, `startAt` is unset, and `state.setup?.agentId` is empty, decided once on mount.
- Use existing tokens and curves (`first-day-motion.ts`); no new colours other than the glow hexes above.

## Review Focus

- A keyboard user pressing Tab during the greeting (to reach Sign out) must not skip it or lose focus → `skipsWelcome("Tab", false) === false` (Task 2).
- Enter or a click on the header's Sign out during the greeting must sign out, not be swallowed as a skip → `skipsWelcome("Enter", true) === false` (Task 2), and the header keeps its z-index above the backdrop and greeting.
- Going Back from step 2 to step 1 must show the glow in the saved colour, not a stale pick or the mascot's default → `backdropColor("personalise", null, {character:"moss", color:"coral"})` returns coral's hex (Task 1).
- A member whose email gives no usable name must see `Hello.`, not `Hello, .` → `welcomeHeading("") === "Hello."` (Task 2).
- Signing out or the flow unmounting mid-greeting must not leave a timer that updates state after unmount → the browser run's `errors` stays `[]`, and the timer and listeners are cleared in effect cleanup (Task 2; reviewer checks the code).

---

### Task 1: Soft-glow backdrop that follows the agent's colour

**Files:**
- Create: `apps/user-ui/src/first-day/Backdrop.tsx`
- Modify: `apps/user-ui/src/first-day/FirstDay.tsx` (render the backdrop, hold the picked colour)
- Modify: `apps/user-ui/src/first-day/PersonaliseStep.tsx` (optional `onLook` prop on `PersonaliseStep`)
- Modify: `apps/user-ui/src/first-day/first-day.css` (backdrop styles; `.first-day-header` and `.first-day-content` get `position: relative; z-index: 1`)
- Test: `apps/user-ui/src/first-day/FirstDay.test.tsx`, `tests/browser/first-day.ts`
- Docs: `docs/PERSONAL_AGENTS.md` (### Motion), `docs/SPEC.md` (first-day flow paragraph near "shows the full-window first-day flow")

**Interfaces:**
- Produces: `backdropColor(step: FirstDayStep | "welcome", picked: AgentColor | null, setup: Pick<PersonalAgentSetup, "character" | "color"> | null): string` (a `#rrggbb` hex), exported from `Backdrop.tsx`.
  - On `"welcome"` and `"personalise"` it returns `picked`, or `initialLook(setup?.character, setup?.color).color`.
  - On `"connect"` and `"first-look"` it returns `setup.color ?? MASCOT_DEFAULT_COLORS[setup.character]` (falling back to `picked` logic when `setup` is null).
  - Always passed through `agentColorHex`.
- Produces: `FirstDayBackdrop({ hex }: { hex: string }): JSX.Element`, rendering `<div className="first-day-backdrop" aria-hidden="true">` with `span.first-day-glow.is-lime`, `span.first-day-glow.is-sun`, and an `AnimatePresence initial={false}` around `motion.span.first-day-glow.is-agent`.
  - The agent span is keyed by `hex`, with `style={{ "--glow": hex }}` and `data-glow={hex}`, and crossfades by opacity over 0.4 s with `EASE_OUT`.
- Produces: `PersonaliseStep` prop `onLook?: (look: Look) => void`, called on mount and on every look change (a `useEffect` on `look`).
- Consumes: `initialLook` (`look-state.ts`), `agentColorHex`, `MASCOT_DEFAULT_COLORS` (`@nest/schemas`), `EASE_OUT` (`first-day-motion.ts`).

- [ ] **Step 1: Write the failing unit tests** in `FirstDay.test.tsx`, in a new `describe("backdrop")`:

```tsx
it("follows the look on step 1 and the saved colour after it", () => {
  expect(backdropColor("personalise", "violet", null)).toBe("#a98af5");
  expect(backdropColor("welcome", null, null)).toBe("#91d767"); // puff + lime when nothing exists
  expect(backdropColor("personalise", null, { character: "moss", color: "coral" })).toBe("#ff7354"); // Back from step 2
  expect(backdropColor("connect", "violet", { character: "moss", color: null })).toBe("#59b6e8"); // mascot default
  expect(backdropColor("first-look", null, { character: "moss", color: "#ff4fa3" })).toBe("#ff4fa3");
});
it("draws one decorative layer with the agent glow", () => {
  const html = renderToStaticMarkup(<FirstDay state={state} username="robin@example.com" mode="takeover" onFinished={noop} />);
  expect(html).toMatch(/class="first-day-backdrop" aria-hidden="true"/);
  expect(html).toContain('data-glow="#a98af5"'); // fixture setup: moss + violet (its saved step opens on step 1)
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx vitest run apps/user-ui/src/first-day/FirstDay.test.tsx`
Expected: FAIL (`backdropColor` is not exported; no `first-day-backdrop` in the markup).

- [ ] **Step 3: Implement `backdropColor` and `FirstDayBackdrop` in `Backdrop.tsx`, add `onLook` to `PersonaliseStep`, and in `FirstDay` keep `const [picked, setPicked] = useState<AgentColor | null>(null)`.**
  - Pass `onLook={look => setPicked(look.color)}` to `PersonaliseStep`.
  - Render `<FirstDayBackdrop hex={backdropColor(shown, picked, setup)} />` as the first child of `content`, before the header.

- [ ] **Step 4: Add the CSS in `first-day.css`.**
  - `.first-day-backdrop`: `position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden`.
  - `.first-day-glow`: absolute, `border-radius: 50%`, a `filter: blur(…)` of about 80 px, and `will-change: transform`.
  - Sizes and positions follow the mockup:
    - `.is-lime`: about 60vw × 70vh, top-left, partly offscreen, `#91d767`.
    - `.is-sun`: about 30vw × 36vh, near the top centre, `#e4ef5a`.
    - `.is-agent`: about 55vw × 65vh, bottom-right, `background: var(--glow)`.
  - Use `color-mix(in srgb, <colour> X%, transparent)`, with about 50% in light and about 22% under `:root[data-theme="dark"]`.
  - Drift keyframes (transform only, 14 s / 16 s / 18 s, `alternate`, `ease-in-out`, `infinite`) only inside `@media (prefers-reduced-motion: no-preference)`.
  - Phone (the existing ≤ breakpoint block): smaller blur and sizes so the glows stay soft and on screen.

- [ ] **Step 5: Run the unit tests and confirm they pass**

Run: `npx vitest run apps/user-ui/src/first-day/`
Expected: PASS, all first-day tests.

- [ ] **Step 6: Extend the browser test.** In `newMember` (`tests/browser/first-day.ts`):
  - On step 1 after the custom colour: `.first-day-backdrop` count is 1, and `.first-day-glow.is-agent` (the last one, once the crossfade settles) has `data-glow` equal to `CUSTOM_HEX`.
  - Assert the same `data-glow` on step 2 and step 3.

  In `reducedMotionMember`, the existing `runningCssAnimations(page) === []` assertions must keep passing with the backdrop present; do not weaken them.

- [ ] **Step 7: Run the browser test**

Run: `npm run test:ui:first-day`
Expected: `first-day browser checks passed`.

- [ ] **Step 8: Update the docs.**
  - `docs/PERSONAL_AGENTS.md` ### Motion: one paragraph on the soft-glow backdrop. It drifts slowly, the agent glow follows the chosen colour, it is still under reduced motion, and it is fainter in dark.
  - `docs/SPEC.md`: one sentence in the first-day flow paragraph.

- [ ] **Step 9: Run lint and commit**

Run: `npm run lint`. Expected: exit 0.

```bash
git add apps/user-ui/src/first-day/Backdrop.tsx apps/user-ui/src/first-day/FirstDay.tsx apps/user-ui/src/first-day/PersonaliseStep.tsx apps/user-ui/src/first-day/first-day.css apps/user-ui/src/first-day/FirstDay.test.tsx tests/browser/first-day.ts docs/PERSONAL_AGENTS.md docs/SPEC.md
git commit -m "feat(onboarding): give the first day a soft glow that follows the agent's colour"
```

---

### Task 2: The first sign-in welcome

**Files:**
- Create: `apps/user-ui/src/first-day/Welcome.tsx`
- Modify: `apps/user-ui/src/first-day/first-day-motion.ts` (add `WELCOME`)
- Modify: `apps/user-ui/src/first-day/FirstDay.tsx` (welcome phase)
- Modify: `apps/user-ui/src/first-day/first-day.css` (welcome layout)
- Test: `apps/user-ui/src/first-day/FirstDay.test.tsx`, `tests/browser/first-day.ts`
- Docs: `docs/PERSONAL_AGENTS.md` (## First-day onboarding and ### Motion), `docs/SPEC.md`

**Interfaces:**
- Consumes: Task 1's `backdropColor(step | "welcome", …)`. During the welcome, pass `"welcome"`.
- Produces in `first-day-motion.ts`: `export const WELCOME = { firstWordS: 0.1, secondWordS: 0.35, subS: 0.9, handOverMs: 2600, exitS: 0.4, riseY: 18, liftY: -24 } as const;`
- Produces in `Welcome.tsx`:
  - `showsWelcome(mode: "takeover" | "layer", state: OnboardingState, startAt?: "connect"): boolean`
  - `welcomeHeading(name: string): string`, returning `Hello, ${name}.` or `Hello.`
  - `skipsWelcome(key: string, inHeader: boolean): boolean`, which is false when `inHeader`, and false for `Tab`, `Shift`, `Control`, `Alt`, `Meta`, `CapsLock`; true otherwise.
  - `WelcomeView({ name }: { name: string }): JSX.Element`, which renders `<section className="first-day-welcome" aria-labelledby="first-day-welcome-title">` with:
    - `<h1 id="first-day-welcome-title" tabIndex={-1}>`, each word a `motion.span` rising `WELCOME.riseY` px → 0 with fade at its delay;
    - `<p>Welcome to Nest.</p>` fading in at `WELCOME.subS`.
- In `FirstDay.tsx`:
  - `const [welcoming, setWelcoming] = useState(() => showsWelcome(mode, state, startAt))`.
  - While welcoming, the `AnimatePresence` child is a frame keyed `"welcome"` with `data-first-day-step="welcome"`, so the existing heading-focus effect focuses the greeting's h1.
  - That frame's motion props are its own: initial and animate opacity 1, exit `{ opacity: 0, y: WELCOME.liftY, transition: { duration: WELCOME.exitS, ease: EASE_OUT } }`.
  - After it, step 1's `StepFrame` enters with the existing `stepTransition`.
  - The focus effect's dependency becomes the displayed key (`welcoming ? "welcome" : shown`).

- [ ] **Step 1: Write the failing unit tests** in `FirstDay.test.tsx`, in a new `describe("welcome")`:

```tsx
const fresh: OnboardingState = { ...state, setup: null, flow: flow({ eligible: true, offerFinish: false }) };
it("greets only a new member's takeover before their agent exists", () => {
  expect(showsWelcome("takeover", fresh)).toBe(true);
  expect(showsWelcome("takeover", { ...fresh, setup: { ...state.setup!, agentId: null, channelId: null } })).toBe(true); // reservation
  expect(showsWelcome("takeover", state)).toBe(false);           // agent exists
  expect(showsWelcome("layer", fresh)).toBe(false);              // Finish setup
  expect(showsWelcome("takeover", fresh, "connect")).toBe(false);
});
it("says hello by name, or plainly without one", () => {
  expect(welcomeHeading("Manol")).toBe("Hello, Manol.");
  expect(welcomeHeading("")).toBe("Hello.");
});
it("skips on clicks and keys, but not on Tab or the header's controls", () => {
  expect(skipsWelcome("Enter", false)).toBe(true);
  expect(skipsWelcome(" ", false)).toBe(true);
  expect(skipsWelcome("Tab", false)).toBe(false);
  expect(skipsWelcome("Shift", false)).toBe(false);
  expect(skipsWelcome("Enter", true)).toBe(false);
});
it("opens on the greeting, with its heading ready for focus", () => {
  const html = renderToStaticMarkup(<FirstDay state={fresh} username="manol@example.com" mode="takeover" onFinished={noop} />);
  expect(html).toContain('data-first-day-step="welcome"');
  expect(html).toMatch(/<h1 id="first-day-welcome-title" tabindex="-1">/);
  expect(html).toContain("Welcome to Nest.");
  expect(html).not.toContain("Your agent is ready");
  const layerHtml = renderToStaticMarkup(<FirstDay state={fresh} username="manol@example.com" mode="layer" onFinished={noop} onClose={noop} />);
  expect(layerHtml).not.toContain("first-day-welcome");
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `npx vitest run apps/user-ui/src/first-day/FirstDay.test.tsx`
Expected: FAIL (`showsWelcome` and the others are not exported).

- [ ] **Step 3: Implement `Welcome.tsx` and `WELCOME`, and wire the phase into `FirstDay.tsx`.**
  - While `welcoming`, one `useEffect` starts `setTimeout(() => setWelcoming(false), WELCOME.handOverMs)`.
  - The same effect adds `document` listeners:
    - `pointerdown`: skip unless the target is inside `.first-day-header`.
    - `keydown`: skip when `skipsWelcome(event.key, Boolean(target.closest(".first-day-header")))`. Don't `preventDefault`.
  - The effect cleanup clears the timer and both listeners.
  - `setWelcoming(false)` is idempotent, so a click during the exit does nothing more.
  - The greeting name is `greetingName(username)`.

- [ ] **Step 4: Add the CSS.**
  - `.first-day-welcome`: a centred grid that fills the content area (`min-height: calc(100dvh - <header height>)`), `text-align: center`, and `cursor: default`.
  - Its h1: Unbounded at about `clamp(40px, 7vw, 76px)` with the brand letter-spacing; the words are `display: inline-block` with a gap.
  - Its p: Inter about 18 px, `var(--nest-muted)`.
  - No CSS animations; Motion drives the entrance, and `MotionConfig reducedMotion="user"` drops the rises and lift under reduced motion, leaving fades.
  - Phone: smaller clamp floor, with no horizontal overflow at 390 px for a long name (`overflow-wrap: anywhere`).

- [ ] **Step 5: Run the unit tests and confirm they pass**

Run: `npx vitest run apps/user-ui/src/first-day/`
Expected: PASS.

- [ ] **Step 6: Extend the browser test** (`tests/browser/first-day.ts`):
  - `newMember` desktop (Robin), before the existing step-1 wait:
    - The heading `Hello, Robin.` is visible and focused (`document.activeElement` is that h1), and `Welcome to Nest.` shows.
    - The header's Sign out is present.
    - Step 1's heading then appears with no input, at least 2400 ms after the greeting showed. Record it in `measured["desktop welcome"]`, and capture `0-welcome`.
  - `newMember` mobile (Kai): wait for `Hello, Kai.`, click the page centre, and step 1's heading appears within 1200 ms of the click. Capture `0-welcome`.
  - `reducedMotionMember` (Lee and Ari):
    - Start `startRecording` before `page.goto`, wait for `Hello, Lee.` (or `Hello, Ari.`), and assert `runningCssAnimations(page)` is `[]`.
    - Wait for step 1's heading, then stop recording and run `assertNoMotion` over those frames under the label `${label} welcome`.
  - `memberFromBefore` (Alex): after the Finish setup layer opens, `.first-day-welcome` count is 0.
  - Existing new-member waits on `/^Your agent is ready/` keep working, because the page's 15 s default timeout covers the 3 s greeting; don't add sleeps.

- [ ] **Step 7: Run the browser test**

Run: `npm run test:ui:first-day`
Expected: `first-day browser checks passed`.

- [ ] **Step 8: Update the docs.**
  - `docs/PERSONAL_AGENTS.md` ## First-day onboarding: the rule for when the greeting shows (takeover, before the agent exists; a reload before Continue replays it; never in Finish setup or Connect your apps), and how it skips.
  - ### Motion: the sequence and the reduced-motion behaviour.
  - `docs/SPEC.md`: one sentence beside Task 1's.

- [ ] **Step 9: Run the full checks and commit**

Run: `npm test && npm run lint && npm run build`. Expected: all exit 0.

```bash
git add apps/user-ui/src/first-day/Welcome.tsx apps/user-ui/src/first-day/first-day-motion.ts apps/user-ui/src/first-day/FirstDay.tsx apps/user-ui/src/first-day/first-day.css apps/user-ui/src/first-day/FirstDay.test.tsx tests/browser/first-day.ts docs/PERSONAL_AGENTS.md docs/SPEC.md
git commit -m "feat(onboarding): greet a new member by name on their first sign-in"
```
