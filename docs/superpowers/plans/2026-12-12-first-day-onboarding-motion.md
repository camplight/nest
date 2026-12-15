# First-day onboarding motion, custom colours and distinct mascots: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the first-day flow feel alive and personal. It adds:

- custom agent colours, rendered everywhere the avatar appears;
- a different default colour for each mascot;
- app-to-agent wires with pulses on the connect step;
- fluid transitions between steps.

**Architecture:**

- **Colours:** `AgentColor` widens from six preset ids to preset-or-`#rrggbb`. The engine `icon` and the product `color` column are both free text, so neither the engine nor the product DB changes.
- **Recolouring:** custom colours are made in the browser by recolouring the lime render's fur pixels on a canvas, cached per (character, colour). All avatar images resolve through one hook.
- **Motion:** use `motion/react` (already a dependency) or CSS. Every animation has a reduced-motion fallback.

**Tech Stack:** TypeScript, Zod, React 18 with Vite, `motion` 13.5.0, Vitest, Playwright browser scripts.

**Spec:** `docs/superpowers/specs/2026-12-12-first-day-onboarding-motion-design.md`. It revises `docs/superpowers/specs/2026-12-12-first-day-onboarding-design.md`, which still holds for everything this spec doesn't change.

## Global Constraints

- **Boundaries and tooling:**
  - Never edit `vendor/orgops`.
  - Use npm, not pnpm.
  - Add no new dependency.
  - Add no product migration, because the `color` column is free text.
- **Colour values:**
  - A colour is a preset id or a lowercase `#rrggbb`. The icon is `<character>:<colour>`, for example `pom:#ff4fa3`.
  - Default colour per mascot: puff `lime`, moss `sky`, muff `coral`, pom `violet`, pip `sun`.
  - New members start on puff + lime.
  - Choosing a mascot also selects its default colour, unless the member has already picked a colour on purpose. A picked colour sticks across mascot changes.
  - The custom swatch is a seventh swatch, labelled "Custom colour", after the six presets. It opens a native `<input type="color">`.
- **Recolouring:**
  - A pixel is fur when, in HLS, saturation > 0.25 and lightness > 0.15. It gets the target's hue and saturation, with new lightness = clamp(l + (target lightness − 0.55) × 0.9).
  - Every other pixel is left unchanged.
  - The source image is `design/avatars/<character>-lime.png`.
- **Fallbacks:** while a recolour is pending, show the lime render. If it fails, show the plain character art.
- **Motion:**
  - Animate only transform, opacity and SVG stroke properties.
  - Every animation needs a `prefers-reduced-motion` fallback (Motion's `useReducedMotion`, or a CSS media query): no movement, only instant or opacity changes.
  - Motion never blocks input.
- **Flow-off instances:** they keep today's behaviour. Custom colours can only be set through the flow-gated step 1 and the flow-gated Appearance setting.
- **Styling:** use existing user-ui tokens and components. Don't use the prototype's CSS.
- **Process:** conventional commits, with no AI attribution trailers. Don't push.
- **Copy:** never mention approvals ("asks you first").

## Review Focus

1. **Custom colours from other clients or old data:** uppercase hex, shorthand `#fff`, a bare name such as `red`, or a 7-character typo. Uppercase is normalised to lowercase, and the rest are rejected by the API and ignored by `parseAgentIcon`, which falls back to the character's plain art. *Test: Task 1, "hex colours are normalised and bad ones rejected".*
2. **The recolour can't run:** the image fails to load, the canvas has no 2D context, or the code runs during static rendering in tests. The avatar shows the lime render, then the plain character art, and never a broken image. *Test: Task 2, "falls back when the canvas is unavailable".*
3. **Many avatars with the same custom colour on one screen,** such as a chat list. Exactly one recolour runs per (character, colour), including while the first is still in flight. *Test: Task 2, "dedupes concurrent recolours".*
4. **Resizing the window, or cards changing height,** for example when a notice appears. Wires stay attached to their cards, and below 720 px there are no wires. *Test: Task 4, "wire geometry follows card positions", plus the browser resize check in Task 6.*
5. **The member asks for reduced motion.** No pulses, wiggle, pops or sliding. Static wires and instant step changes remain. *Test: Task 6, the reduced-motion browser pass.*

---

### Task 1: Colour model accepts custom hex

**Files:**
- Modify: `packages/schemas/src/onboarding.ts`
- Modify: `apps/api/src/onboarding.ts`, only if any code there assumes a preset id (for example, a `switch` on colour). The Zod schema change flows through `/agent` and `/appearance` by itself.
- Test: `packages/schemas/src/onboarding-apps.test.ts` and `apps/api/src/onboarding.test.ts`

**Interfaces:**
- Produces, in `@nest/schemas`:
  - `AgentPresetColorSchema = z.enum(["lime","sky","coral","violet","sun","pearl"])` and `type AgentPresetColor`.
  - `AgentColorSchema`: preset or `/^#[0-9a-fA-F]{6}$/`, transformed to lowercase. `type AgentColor = AgentPresetColor | \`#${string}\``.
  - `AGENT_COLORS: readonly {id: AgentPresetColor; hex; label}[]`, unchanged.
  - `MASCOT_DEFAULT_COLORS: Record<AgentCharacter, AgentPresetColor>` = `{puff:"lime", moss:"sky", muff:"coral", pom:"violet", pip:"sun"}`.
  - `agentColorHex(color: AgentColor): string`, which returns the preset's hex or the custom hex itself.
  - `isCustomColor(color: AgentColor): color is \`#${string}\``.
  - `agentIcon` and `parseAgentIcon` accept and return hex colours. `parseAgentIcon` lowercases them.

- [ ] **Step 1: Write the failing tests**
  - In `onboarding-apps.test.ts`, test `"hex colours are normalised and bad ones rejected"`:
    - `parseAgentIcon("pom:#FF4FA3")` → `{character:"pom", color:"#ff4fa3"}`.
    - `parseAgentIcon("pom:#fff")`, `parseAgentIcon("pom:red")` and `parseAgentIcon("pom:#ff4fa3x")` → `null`.
    - `agentIcon("pom","#ff4fa3")` → `"pom:#ff4fa3"`.
    - `AgentColorSchema.parse("#ABCDEF")` → `"#abcdef"`.
    - `agentColorHex("violet")` → `"#a98af5"`.
    - `agentColorHex("#123456")` → `"#123456"`.
    - `MASCOT_DEFAULT_COLORS` deep-equals the constraint values.
  - In `apps/api/src/onboarding.test.ts`, test `"custom colours are stored and written to the icon"`:
    - POST `/agent` with `color:"#FF4FA3"` → 200, `setup.color === "#ff4fa3"`, and engine `icon === "pom:#ff4fa3"`.
    - PATCH `/appearance {character:"pip", color:"#14b8a6"}` → 200, icon `"pip:#14b8a6"`.
    - PATCH with `color:"#fff"` → 400.
- [ ] **Step 2: Run the tests and check they fail.** `npx vitest run packages/schemas apps/api/src/onboarding.test.ts`
- [ ] **Step 3: Implement** the Interfaces above. Fix any type errors in user-ui that the widened type causes, such as `AGENT_COLORS.find(c => c.id === color)`, by switching to `agentColorHex`.
- [ ] **Step 4: Run the tests and lint.** Same command, plus `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(onboarding): custom hex agent colours`

---

### Task 2: Recolouring and one avatar source for every avatar

**Files:**
- Create: `apps/user-ui/src/components/avatar-recolour.ts`
- Modify: `apps/user-ui/src/components/AgentAvatar.tsx`
- Modify: the direct image users, so they render through the hook:
  - `apps/user-ui/src/first-day/LookPickers.tsx`
  - `apps/user-ui/src/first-day/ConnectStep.tsx:89`
  - `apps/user-ui/src/first-day/SetupCard.tsx:19`
- Test: `apps/user-ui/src/components/avatar-recolour.test.ts` and `apps/user-ui/src/components/AgentAvatar.test.tsx`

**Interfaces:**
- Consumes `parseAgentIcon`, `isCustomColor` and `AgentColor` from Task 1.
- Produces, in `avatar-recolour.ts`:
  - `isFurPixel(r: number, g: number, b: number): boolean`.
  - `recolourPixels(data: Uint8ClampedArray, targetHex: string): void`, which works in place on RGBA data.
  - `recolouredAvatar(character: AgentCharacter, hex: string, load?: (src: string) => Promise<HTMLImageElement>): Promise<string>`. It returns a data URL. Results and in-flight promises are cached in one module-level `Map` keyed by `` `${character}:${hex}` ``, and failures are not cached.
- Produces, in `AgentAvatar.tsx`:
  - `useAvatarSrc(icon: string | null | undefined, name: string): string`. It returns a full URL including `BASE_URL`.
    - Preset or no colour: the static PNG, as `avatarSource` already resolves it.
    - Custom colour: first the lime render URL, then the data URL once it is ready. If the recolour rejects, `design/avatars/<character>.png`.
  - `AgentAvatar` uses the hook, and its props are unchanged.
  - `avatarSource` stays for presets. For a custom colour it returns the lime render path.

- [ ] **Step 1: Write the failing tests**
  - `"fur pixels move and eyes, pupils and the circle stay"`:
    - `isFurPixel(145,215,103)` (lime fur) → true.
    - `isFurPixel(250,250,250)` (eye white), `isFurPixel(5,5,5)` (pupil) and `isFurPixel(2,24,20)` (circle) → false.
    - After `recolourPixels` with `"#1e3a8a"`, a 4-pixel buffer [lime fur, eye white, pupil, circle] keeps pixels 2–4 byte-identical and moves pixel 1's hue to within 5° of the target hue.
  - `"dedupes concurrent recolours"`: two simultaneous `recolouredAvatar("pom","#ff4fa3", load)` calls with a counting `load` stub → `load` is called once, and both resolve to the same string.
  - `"falls back when the canvas is unavailable"`: under the test environment (no DOM canvas), `recolouredAvatar` rejects. A failed key is retried on the next call, so `load` is called again.
  - In `AgentAvatar.test.tsx`: `avatarSource("pom:#ff4fa3","x")` → `"design/avatars/pom-lime.png"`. Static render of `AgentAvatar` with a custom-colour choice in context → `<img src` ends with `pom-lime.png`.
- [ ] **Step 2: Run the tests and check they fail.** `npx vitest run apps/user-ui/src/components/avatar-recolour.test.ts apps/user-ui/src/components/AgentAvatar.test.tsx`
- [ ] **Step 3: Implement** the Interfaces. `recolouredAvatar` draws the image on an `OffscreenCanvas` if one exists, otherwise on a `document.createElement("canvas")`, then reads with `getImageData`, recolours, and writes back with `toDataURL("image/png")`. Point the three direct users at the hook, or at a small `<AvatarImage icon name size>` built on it.
- [ ] **Step 4: Run the tests and lint.** The same command plus `npx vitest run apps/user-ui/src/first-day` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(ui): recolour agent avatars for custom colours`

---

### Task 3: Distinct mascot defaults and the custom swatch

**Files:**
- Modify:
  - `apps/user-ui/src/first-day/LookPickers.tsx`
  - `apps/user-ui/src/first-day/PersonaliseStep.tsx`
  - `apps/user-ui/src/first-day/AgentAppearance.tsx`
- Create: `apps/user-ui/src/first-day/look-state.ts`
- Test:
  - `apps/user-ui/src/first-day/look-state.test.ts`
  - the existing `PersonaliseStep.test.tsx` and `AgentAppearance.test.tsx`

**Interfaces:**
- Consumes `MASCOT_DEFAULT_COLORS`, `agentColorHex` and `isCustomColor` (Task 1), and `useAvatarSrc` (Task 2).
- Produces, in `look-state.ts`:
  - `type Look = {character: AgentCharacter; color: AgentColor; colorPicked: boolean}`.
  - `initialLook(character?: AgentCharacter | null, color?: AgentColor | null): Look`. With no stored colour it returns `{character, color: MASCOT_DEFAULT_COLORS[character], colorPicked: false}`. With a stored colour it sets `colorPicked: true`. With nothing it returns puff + lime.
  - `pickCharacter(look: Look, character): Look`, which applies the mascot's default only while `!colorPicked`.
  - `pickColor(look: Look, color): Look`, which sets `colorPicked: true`.
  - `previewColor(look: Look, character): AgentColor`. A picked colour previews on every mascot. Otherwise each mascot shows its own default.
- `LookPickers` props change from `{character, color, …, onColor}` to `{look: Look, busy, onLook(next: Look)}`.

- [ ] **Step 1: Write the failing tests**
  - `"each mascot previews its own default until a colour is picked"`:
    - `previewColor(initialLook(), "moss")` → `"sky"`.
    - After `pickColor(…, "#ff4fa3")`, `previewColor(…, "moss")` → `"#ff4fa3"`.
  - `"choosing a mascot takes its default unless a colour was picked"`:
    - `pickCharacter(initialLook(), "pom").color` → `"violet"`.
    - `pickCharacter(pickColor(initialLook(), "sky"), "pom").color` → `"sky"`.
  - `"stored looks count as picked"`: `initialLook("moss", null).colorPicked` → false and its color is `"sky"`. `initialLook("moss", "coral").colorPicked` → true.
  - View test `"shows a custom colour swatch"`: static render of `LookPickers` contains a button labelled "Custom colour" and an `<input type="color"`. With `look.color = "#ff4fa3"` that swatch is `aria-pressed="true"`.
  - View test `"mascot buttons show different colours by default"`: the five mascot `<img src` values all differ.
  - Update the existing appearance-mode test (`"appearance mode keeps the name and the current look"`). A stored moss with null colour now starts on moss + sky, not lime. Rule: a null stored colour shows the mascot's default. Keep Task 1's "NULL colour counts as a change and is PATCHed" behaviour.
- [ ] **Step 2: Run the tests and check they fail.** `npx vitest run apps/user-ui/src/first-day`
- [ ] **Step 3: Implement.**
  - The custom swatch is a `<label>`-wrapped visually hidden `<input type="color">` styled as the seventh swatch. Its value is the current custom colour, or the current preset's hex.
  - `onChange` and `onInput` both call `pickColor` with the lowercase value.
  - `PersonaliseStep` and `AgentAppearance` hold a `Look` and send `look.color`.
- [ ] **Step 4: Run the tests and lint.** Same command plus `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(onboarding): distinct mascot colours and a custom colour picker`

---

### Task 4: Connect step wires, pulses, wiggle and chip pop

Before starting, read the Emil Kowalski skill notes the controller saved for this plan (`animate`, `choreograph`, `animation-performance`; the path is in the dispatch). Durations and easings come from their tables.

**Files:**
- Create: `apps/user-ui/src/first-day/ConnectWires.tsx`
- Create: `apps/user-ui/src/first-day/wire-geometry.ts`
- Modify:
  - `apps/user-ui/src/first-day/ConnectStep.tsx`
  - `apps/user-ui/src/first-day/first-day.css`
- Test: `apps/user-ui/src/first-day/wire-geometry.test.ts` and `ConnectStep.test.tsx`

**Interfaces:**
- Consumes `agentColorHex` (Task 1) and `useAvatarSrc` (Task 2).
- Produces:
  - `wirePath(from: {x: number; y: number}, to: {x: number; y: number}): string`. It returns a cubic Bézier `d` from the card's right-centre to the avatar's left-centre, with horizontal control points at 45% of the gap.
  - `wireAnchors(cards: DOMRect[], avatar: DOMRect, origin: DOMRect): {from; to}[]`. Its coordinates are relative to `origin`.
  - `ConnectWires({apps, states, color, containerRef, cardRefs, avatarRef})`. It renders one `aria-hidden` SVG with one `<path data-app=<id> data-live=<bool>>` per app, plus a pulse path for each live one. It re-measures with a `ResizeObserver` on the container and the cards, and renders nothing below 720 px (`matchMedia("(max-width: 720px)")`).
  - `ConnectStepView` gains a `justConnected: OnboardingAppId | null` prop. The stateful `ConnectStep` sets it for about one second after an app goes live, and it drives the wiggle and the wire draw-in.

Behaviour:
- **Faint wires:** dashed, using the border colour token.
- **Live wires:** solid, `stroke = agentColorHex(color)`.
- **Pulses:** each pulse is a short dash travelling towards the agent using `stroke-dashoffset`. Pulses are offset per wire by different amounts, never the same delay each.
- **New connection:** the wire draws in through `pathLength` 0→1. The avatar wiggles once, as a scale and rotate keyframe under 600 ms. Only newly added chips pop in, from scale 0.9 and opacity 0, with varied small delays; existing chips never re-animate. The bubble crossfades on text change.
- **Reduced motion:** static wires, no pulse, no wiggle and no pop.

- [ ] **Step 1: Write the failing tests**
  - `"wire geometry follows card positions"`:
    - `wireAnchors([rect(0,0,300,60), rect(0,80,300,60)], rect(500,40,120,120), rect(0,0,800,400))` → `from` = `{x:300, y:30}` and `{x:300, y:110}`, and both `to` = `{x:500, y:100}`.
    - `wirePath({x:0,y:0},{x:100,y:50})` → `"M0 0 C45 0 55 50 100 50"`.
  - `"renders one wire per app with live state"`: static render of `ConnectStepView` with Trello live and the others available contains six `data-app=` paths, exactly one with `data-live="true"` (trello), and `aria-hidden="true"` on the SVG. In static render, assume desktop width: the view renders wires unless the media query says narrow.
  - `"only new chips are marked for entrance"`: with `justConnected:"trello"`, only the Trello chips carry the entrance marker attribute or class, and the Google chips don't.
- [ ] **Step 2: Run the tests and check they fail.** `npx vitest run apps/user-ui/src/first-day`
- [ ] **Step 3: Implement** the Interfaces and behaviour.
- [ ] **Step 4: Run the tests and lint.** Same command plus `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(onboarding): app wires and connect feedback on the connect step`

---

### Task 5: Step transitions, sheet motion and picker feedback

Read the same skill notes as Task 4.

**Files:**
- Modify:
  - `apps/user-ui/src/first-day/FirstDay.tsx`
  - `PersonaliseStep.tsx`
  - `ConnectStep.tsx`
  - `AppSheet.tsx`
  - `LookPickers.tsx`
  - `first-day.css`
- Test: `apps/user-ui/src/first-day/FirstDay.test.tsx`

**Interfaces:**
- Consumes the components from Tasks 2–4.
- Produces:
  - A shared `layoutId="first-day-agent"` on the step-1 preview portrait and the step-2 agent portrait, inside one `LayoutGroup` in `FirstDay`.
  - `AnimatePresence mode="popLayout"` around the step body.
  - An exported `stepTransition(reduced: boolean)`, which returns the Motion `initial`, `animate`, `exit` and `transition` props used for step bodies. Reduced motion gives opacity only, with duration 0.

Behaviour:
- **Step change:** the old step fades out quickly while the new one fades in with a small upward offset. They overlap, and the portrait moves on its own `layoutId`.
- **Focus:** the step heading still takes focus on mount. Keep the existing focus effect working under `AnimatePresence`.
- **App sheet:** it slides up from the bottom at ≤720 px and scales in slightly from centre on desktop. Exit is faster than entry. The existing focus trap and Escape handling keep working.
- **Picker feedback:** mascot and swatch buttons scale down briefly on press, via CSS `:active` transform. The step-1 preview crossfades between looks.
- **Reduced motion:** no transforms anywhere, only instant or opacity changes.

- [ ] **Step 1: Write the failing tests**
  - `"step transitions respect reduced motion"`:
    - `stepTransition(true)` has no `y` or `scale` keys in `initial`, `animate` or `exit`, and `transition.duration === 0`.
    - `stepTransition(false)` has an `initial.y` > 0 and an `exit.opacity === 0`.
  - `"both portraits share the layout id"`: static renders of the personalise view and the connect view each contain the shared portrait. Export a `FIRST_DAY_PORTRAIT_ID` constant and assert that both components use it.
- [ ] **Step 2: Run the tests and check they fail.** `npx vitest run apps/user-ui/src/first-day`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests and lint.** Same command plus `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(onboarding): fluid step and sheet transitions`

---

### Task 6: Browser checks, docs and screenshots

**Files:**
- Modify: `tests/browser/first-day.ts`, `docs/PERSONAL_AGENTS.md`
- Add: this plan and its spec are already on the branch. Don't re-add them.

- [ ] **Step 1: Extend the browser script.** Run it at desktop 1440×900 and mobile 390×844 unless a check says otherwise.
  1. On step 1, the five mascot images have five different `src` values.
  2. Choose "Custom colour" and set `#ff4fa3` via the input. The preview `img` becomes a `data:image/png` URL. Continue, and the engine icon is `<character>:#ff4fa3`. The connect-step avatar is also a data URL.
  3. **Desktop only:** after Trello goes live, the connect step has one wire per enabled app, and `[data-app="trello"][data-live="true"]` exists.
  4. **Desktop only:** resize to 1100 px wide, and every wire's start point still lies within 4 px of its card's right edge. Then resize to 700 px and there are no wires.
  5. **Reduced motion:** run a pass with `page.emulateMedia({reducedMotion: "reduce"})` through step 1 → step 2 → open a sheet. Collect `document.getAnimations()` while transitions run; it is empty, or has only opacity animations with zero duration. No element has a running CSS animation (`animation-name` other than `none` with `animation-play-state: running`).
  6. All existing checks still pass.

  Save screenshots outside the repo, including one mid-pulse on desktop.
- [ ] **Step 2: Run it.** `npm run test:ui:first-day`. Expected: it ends with `first-day browser checks passed`. No live Nest is running on this host.
- [ ] **Step 3: Update the docs.** In `docs/PERSONAL_AGENTS.md`, cover:
  - custom colours: hex in the icon, recoloured in the browser;
  - per-mascot defaults;
  - the reduced-motion behaviour.
- [ ] **Step 4: Lint and commit.** `npm run lint`, then commit `test(onboarding): motion, custom colour and reduced-motion browser checks`.
