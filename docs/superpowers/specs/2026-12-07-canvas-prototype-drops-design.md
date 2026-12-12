# Canvas drops, invite step and participant filter — design

Branch: `feat/switchyard-canvas` (behind `NEST_ENABLE_CANVAS`). Design reference: the vision mockup
`switchyard-nest-vision.html` (outside the repo; excerpts are copied into the plan's workspace). Approved by the person
on 2026-12-07 ("go, looks good").

## Intent

Four canvas interactions behave differently from the prototype without a recorded reason. One of them removes an agent
from a chat when the person meant to add it elsewhere. Make them work as the prototype does, within what the engine can
honestly do.

## Goals

1. **Face onto another chat invites.** Dragging an agent's face from a card onto another card adds the agent there and
   keeps it in the first. The drag label reads `Also invite {agent} to "{title}"`; on its own card, `Keep {agent} here`;
   anywhere else, today's `Remove {agent} from "{title}"`. The drop on another card opens the invite step (4).
2. **Loose chat onto a chat places and links.** A single loose chat dropped on a card is placed just below and to the
   right of it (the mockup's `place(c, {x: r.x + r.w/2 + 40, y: r.y + r.h + 110}, t.id)`, card top-left 132 left and
   40 above that point) and linked from that card to it with the normal link (`connect(from, to)`), whose popover opens.
   The drag label reads `Place and link to "{title}"`. Several chats dropped at once are only placed, as today.
3. **Participant filter.** In an open chat with more than two participants (people and agents, Switchyard excluded), a
   row of chips between the setup line and the messages: `Everyone` and one per participant (avatar and name). A chip
   shows only that participant's messages. Not saved; cleared when the chat changes; combines with the existing app
   filter. Sending a message clears the chip unless it is you; with an app filter on, a person chip with nothing to
   show is disabled (and falls back to `Everyone`).
4. **Invite step.** Dropping an agent on a chat card (from the tray, the picker, or a face from another card) opens a
   popover at the drop point instead of adding at once:
   - header: avatar, `Invite {agent}`, small `to "{title}"`;
   - `Its job here`: an input, placeholder `What should {agent} do here?`, and suggestion chips `Review what's here`,
     `Summarize where this stands`, `Take the next step` (a chip fills the input);
   - `It will see`: plain lines, no checkboxes: `This chat's history`, `{area} context` only when that area is the chat's home (agents read only the home area),
     and `Linked: {title}` for each chat linked into it;
   - footer: `Cancel` and `Invite {agent}`. Enter confirms, Esc cancels, a click outside cancels.
   On confirm the agent is added (today's `add`). A non-empty job is then posted in that chat as the person, through
   the normal send path, as `@{agent} {job}` with the agent mention and `targetAgentName` (like `nudgeMessage`). A
   blank job only adds the agent. A face dropped on a chat the person cannot add to (including a locked card) shows
   the can't-add toast and opens no popover. A loose chat dropped on a card links only when flows are on.

## Non-goals

- The mockup's area drop ("keeps an eye on"): needs engine behaviour; dropping on an area keeps starting a chat
  (approved in the agent-drop design).
- `It can use` grants and `Runs on`: the canvas has no per-agent grant or runner data (recorded deviation); omitted.
- Per-agent suggestions: Nest has none; the three generic suggestions are used for every agent.

## Anti-goals

- Checkboxes under `It will see`: the engine cannot hide part of a chat from one agent, so they would promise
  something false.
- Any change that removes an agent without the person dropping it away from every card.

## Constraints

- Only people who can manage the target card may invite (today's `manageable`, `CANT_ADD` copy); an agent already in
  the chat gets today's `{agent} is already in this chat`.
- Link creation follows today's rules and errors (`flowError`), view-role canvases cannot link.
- Reuse existing styles and copy patterns; any new element follows the mockup's markup and classes (`#invite`,
  `.iv-*`, `.filters`, `.chip`).

## Approaches

Only one sensible way: extend the existing Surface gestures and CanvasView handlers, add one popover component and a
thread-level filter beside the app filter. A per-chat stored instruction (instead of posting the job) needs engine
support (Phase 4, U1) and is not possible now.

## Calls made for the person

- Job is posted as a message that wakes the agent; blank job posts nothing (the mockup posted a default job).
- Multi-chat drops onto a card are placed without links.
- Filter chips combine with the app filter.

## Left to the builder

Component layout, the exact popover positioning (keep it inside the viewport as the mockup does), and how the Surface
reports the card under a loose-chat drop.
