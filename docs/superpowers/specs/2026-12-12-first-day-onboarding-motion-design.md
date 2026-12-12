# First-day onboarding: motion, custom colours and distinct mascots

Approved 2026-12-12. A revision of
`2026-12-12-first-day-onboarding-design.md` after the first local test.

## Intent

The flow works but feels static and samey. After trying it, the user wants it
to feel alive and personal:

- On the connect step, show connected apps flowing into the agent, as the
  prototype did.
- Allow any colour, not only the six swatches.
- Make the five mascots look different from each other in the picker.
- Make moving between steps fluid.

## Goals

- Wires from each app card to the agent on desktop. Connected wires glow in
  the agent's colour, with pulses travelling towards the agent.
- Connecting an app gives the agent a short wiggle. New ability chips pop in.
- A custom colour, picked with a colour picker, works everywhere the agent's
  avatar is shown, not only in onboarding.
- Each mascot has its own default colour in the picker.
- Step changes and the app sheet move smoothly.

## Non-goals

- New mascot art or re-rendering the PNGs.
- Motion anywhere else in Nest.
- Changing the flow's steps, copy or rules.

## Anti-goals

- Motion that blocks input or makes the member wait. Every control works as
  soon as it is visible.
- Motion when the member has asked for reduced motion. It falls back to
  instant changes or plain fades.
- Recoloured eyes or a recoloured dark circle on a custom colour.
- Jank on low-end laptops. Animate only transform, opacity and SVG stroke
  offsets.

## Constraints

- Styling still blends with the current Nest UI. The prototype sets flow, not
  look.
- `motion` (13.5.0) is already a user-ui dependency. Use it, or CSS where CSS
  is enough. Add no new library.
- The engine `icon` is any string (`vendor/orgops/packages/schemas`), so
  `pom:#ff4fa3` needs no engine change. The product `color` column is free
  text, so no migration is needed.
- Instances with the flow off must keep today's behaviour. A custom colour
  can only be set through the flow or the Appearance setting, both of which
  are flow-gated.

## Approaches

**Custom colour:**
1. **Recolour in the browser (chosen).** Load the mascot's lime render and
   change only its fur pixels: saturated and not dark. The new hue and
   saturation come from the target colour, and lightness is shifted towards
   it. Eyes, pupils and the dark circle are near-neutral, so they stay as
   they are.
   - A test on all five mascots looked right for pink, navy, brown, teal,
     orange and near-black. Near-white loses a little fur detail.
   - Cost: a canvas pass of about 93k pixels per mascot and colour, cached as
     a data URL.
2. **Pre-render more swatches.** Rejected: it isn't "any colour".
3. **CSS `hue-rotate` only.** Rejected: it can't reach dark, light or
   desaturated colours, and it shifts the circle's tint.

**Motion:** the choreography follows Emil Kowalski's `animate`, `choreograph`
and `animation-performance` skills (MIT,
github.com/emilkowalski/skills). Onboarding happens once per member, so it
may use more expressive motion than everyday screens.

## Design

### Colours

- `AgentColor` becomes a preset id (`lime`, `sky`, `coral`, `violet`, `sun`,
  `pearl`) or a custom `#rrggbb`, lowercase.
  - The icon is `<character>:<colour>`.
  - The API accepts either form wherever it accepts a colour.
  - `parseAgentIcon` parses both, and rejects other strings as today.
- **Default colour per mascot:**

  | Mascot | Default |
  |---|---|
  | puff | lime |
  | moss | sky |
  | muff | coral |
  | pom | violet |
  | pip | sun |

  - Every mascot button shows its own default until the member picks a colour.
  - Choosing a mascot also selects its default colour, unless the member has
    already picked a colour on purpose. After that, the picked colour sticks
    across mascot changes.
  - New members start on puff + lime, as today.
- **Custom swatch:** a seventh swatch, labelled "Custom colour", sits after
  the six presets and opens the native colour input.
  - While a custom colour is chosen, the swatch shows it and is pressed.
  - All mascot buttons then preview that colour.
- **Rendering custom colours:** a shared avatar helper resolves an icon to an
  image URL. Presets keep their static PNGs. A custom colour resolves to a
  recoloured data URL, built once per (character, colour) and cached for the
  session.
  - `AgentAvatar`, `LookPortrait`, the connect-step portrait and `SetupCard`
    all use the helper.
  - While a first recolour is being built, the plain lime render shows. When
    the colour changes again, the previous recolour of the same character
    stays until the new one is ready. If it fails, the plain character art
    shows.

### Connect step

- **Desktop (two columns):** one inline SVG (`aria-hidden`) draws a curved
  wire from the right edge of each card to the avatar.
  - Unconnected wires are faint and dashed.
  - Live wires are solid in the agent's colour and carry a pulse travelling
    towards the agent. Pulses are offset per wire so they don't march in step.
  - Wires redraw on resize and when cards change height.
- **When an app goes live:**
  - its wire draws in;
  - the avatar does one short wiggle (scale and rotate, under 600 ms);
  - only the new chips pop in, with small varied offsets;
  - the speech bubble crossfades.
- **Phone (single column):** no wires, because the cards stack under the
  avatar. The wiggle and chip pop still run.

### Transitions

- **Personalise → connect:** the avatar portrait is the shared element. It
  moves and resizes from its step-1 position to its step-2 position (Motion
  `layoutId`). The rest of the old step fades out quickly and the new step
  fades in with a small upward offset. Nothing waits for the avatar.
- **Step headings:** focus still moves to the heading, as now.
- **App sheet:** slides up from the bottom on phones and scales in slightly
  from centre on desktop. It exits faster than it enters.
- **Picker feedback:** a pressed mascot or swatch scales briefly. The step-1
  preview crossfades between looks.
- **Reduced motion:** no wires animate, though static wires stay. No wiggle,
  no pops and no movement. The shared avatar jumps, and other changes are
  instant or opacity-only.

## Left to the builder

- Exact durations and easings, chosen per the skills' tables.
- The wire curve shape, and how far pulses travel.
- Thresholds for the fur recolour, starting from the test that worked:
  saturation > 0.25 and lightness > 0.15. Target hue and saturation; the
  lightness shift is 0.9 × (target lightness − 0.55).
- Whether the recolour runs in a Web Worker. Main thread is fine if a pass
  stays under about 16 ms.

## Testing

- **Unit:**
  - `parseAgentIcon` and `agentIcon` with hex colours, including bad hex.
  - The API accepting hex on `/agent` and `/appearance`, and rejecting
    `#fff` and `red`.
  - The per-mascot defaults and the "picked colour sticks" rule.
  - The fur-pixel classifier: eye white, pupil and circle pixels unchanged;
    fur pixels moved.
- **Browser (extend `tests/browser/first-day.ts`):**
  - Pick a custom colour, then check the avatar is a data URL and the icon
    is `<char>:#rrggbb`.
  - Mascot buttons show different colours by default.
  - Desktop shows one wire per app card, with live wires marked.
  - With `reducedMotion: "reduce"`, no animations run (check the computed
    `animation-name` and transition durations).
- **Screenshots:** desktop and 390 px, plus a short screen recording of the
  connect step for the PR, if the tooling allows.
