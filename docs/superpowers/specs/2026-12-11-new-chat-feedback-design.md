# New chat: immediate feedback and one less round trip

## Intent

Starting a chat from the canvas showed nothing for 4–10 s on production. Measured on 2026-12-11, the wait broke down as:

- `GET /api/projects/members`, used only to find the person's own agent: 2.8 s in one run, 8.4 s in another.
- `POST /api/projects`.
- A refresh of the chat list.
- Placing the card.

Every step waits behind a busy engine. People could not tell that anything was happening. The user asked for two things in one PR:

1. Visible feedback from the click until the chat opens.
2. A faster creation path.

## Goals

- **Feedback the moment someone clicks.** This covers the toolbar's New chat (and the C key), an area's `+ Chat`, and an agent dropped on empty canvas:
  - **Ghost card:** appears where the chat will land. It is dashed, says "Starting chat…" and pulses softly.
  - **New chat button:** shows a spinner and is marked busy.
- **The ghost becomes the chat.** The real card takes the ghost's exact spot, flashes lime once (the existing `flashCard`), and the chat opens as today.
- **Failure:** the ghost disappears and today's toast explains what happened.
- **Fewer round trips.** The canvas no longer calls `/api/projects/members` before creating. `POST /api/projects` takes `withPersonalAgent: true`, and the server adds the person's own agent itself.

## Non-goals

- **The bottom "Start a chat" box.** It already loads the roster when it mounts and says "Starting…".
- **The engine-side load:** runner traffic and the PENDING backlog. That is handled by OrgOps (#127 plus the PENDING index), which ships separately as a submodule bump.

## Approaches

| Approach | Trade-off |
|---|---|
| Loading UI only | Makes the wait visible but leaves it as long. Rejected: the user wants both. |
| Optimistic card: create the card with a temporary id and swap it for the real chat later | Board state would hold a fake channel id that other viewers and the server never see. Rejected as too risky. |
| **Local ghost plus server-side personal agent (chosen)** | The ghost lives only in the creating person's view and is never written to the board. The server resolves the personal agent in the same request that creates the chat. |

## Design

**Landing spot first.** `newChat` computes the spot before any network call, using today's rules:
- **Toolbar:** a grid at the view centre, moved below cards it would cover.
- **Area:** `slotInArea`.
- **Drop:** `startSpot`.

It shows the ghost there. Once the chat exists, it works the spot out again against the current board: a moved area is followed, a deleted one falls back to the view centre, and cards placed meanwhile are avoided. Usually this is the ghost's own spot. The area still grows to fit, as today.

**Ghost.** Surface draws a `pendingChat` rectangle in the world layer:
- It is a dashed, card-sized box with a small spinner and the text "Starting chat…".
- It has `role="status"`, so screen readers announce it.
- Its pulse respects `prefers-reduced-motion`.
- Nobody can interact with it.

**Busy button.** ToolRail's New chat gets `busy`:
- The icon is replaced by a spinner.
- The button gets `aria-busy`.
- A click while a chat is already starting does nothing, as today with `startingChat`.

**Server.**
- `NewProjectSchema` gains an optional `withPersonalAgent: boolean`.
- When it is true and no agent member was sent, the server looks up the person's own agent with today's checks: the product mapping, plus the engine agent being PRIVATE, owned by them, and CLASSIC/RLM. If found, that agent is added as a member.
- An agent verified this way skips the full roster read (`memberOptions`), which is the expensive part.
- **Retries:** the reservation's `request_json` records `withPersonalAgent` rather than the resolved agent, so a retry with the same id stays idempotent.
- The canvas sends the flag. An agent drop sends the dropped agent as before.
- `/api/projects/members` and its personal-agent logic share one helper.

## Left to the builder

- Exact CSS values. Reuse the mockup's dashed `.part.sleep` look and `canvas-card-pulse` colours.
- Test names.
