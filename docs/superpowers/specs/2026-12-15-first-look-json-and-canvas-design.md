# First look per app, JSON findings, and a starter canvas

Status: approved for planning pending review, 2026-12-15. Part of the first-day onboarding (PR #137, branch `feat/first-day-onboarding`).

## Intent

Testing showed two problems with the first look.

- **It's slow.** The agent only starts looking when the member presses "See what <agent> found". That screen then waits one to two minutes, sometimes longer.
- **It's fragile.** The agent's reply is free text: filler messages, ignored formats, and an answer wrapped in a raw JSON envelope. Some of that reaches the screen as a garbled "Here's what I found".

What we want instead:

- The agent glances at each app as soon as it's connected, so most findings are ready when the member reaches the screen.
- The agent answers in a small JSON object that the screen reads, not prose.
- The same JSON seeds the member's first canvas. "Start chatting" lands on a private canvas, between the member and their agent only, with one chat per app where the agent found something. Each chat opens with the agent's own first line about that finding, so the workspace is set up and has something to talk about from the first minute.

## Decisions (user, 2026-12-15)

1. **One working chat for exploring.** There is no chat per app for exploring. A per-app request goes out when the app is connected.
2. **The agent answers with JSON.** The UI uses it for the cards, and the canvas chats are set up from it.
3. **The first canvas is only the member and their agent.** There is no team area, and nothing is shared with others.
4. **Canvas chats are created only for apps where the agent found something.** "Nothing urgent" apps get a card on the screen but no chat.

## Goals

- **Early start.** A per-app look starts when that app goes live in step 2, not on the first-look screen.
- **Machine-readable findings.** One JSON object per app, parsed tolerantly.
- **"Start chatting" lands on a private canvas.**
  - It has one area, "Me & <agent>".
  - The area holds the agent's main chat plus one chat per app with a finding.
  - Each finding chat opens with the agent's opener line.
  - The canvas opens with the main chat selected.
- **Works without the canvas.** Where the canvas is switched off (`NEST_ENABLE_CANVAS` unset), the finding chats are still created and show in the sidebar, and "Start chatting" opens the main chat as today.

## Non-goals

- Sharing the canvas or adding teammates.
- Changing routines ("Teach <agent> a habit"). They stay schedules in the main chat.
- Re-running looks after onboarding.
- Changing OrgOps. Everything here goes through the engine HTTP API.

## Anti-goals

- Raw JSON, filler or envelopes visible to the member, on the screen or in their chats.
- Empty "Nothing urgent" chats cluttering the first canvas.
- A double click, reload or provider return creating a second working chat, a second request for the same app, or a second canvas.

## Behaviour

### 1. The working chat and per-app requests

- **New route `POST /api/onboarding/looks`, body `{ app }`.**
  - Called by the connect step when an app goes live, meaning its first grant is saved.
  - It also covers a provider return that lands live.
  - The server ensures the member's working chat exists, then posts the per-app request into it as the member, using the member's request headers like the other onboarding engine calls.
  - It answers `{ channelId, requestId }`, where `requestId` is the engine event id of the request.
- **The working chat.**
  - A private chat owned by the member, named `First look`, created the way the agent's main chat is created today: `POST /api/channels`, then the agent subscribed.
  - It gets its own metadata marker, not the main chat's `metadata.nestPersonalAgent`, which `channel()` uses to find the main chat. The marker lets a lost create response be recovered instead of duplicated.
  - Its id is stored in the product DB.
  - It is deleted once onboarding no longer needs it (see 3), never archived: archived chats still show under the chat list's Archived filter, and they would expose the raw requests. It is never placed on the canvas.
- **Apps that are already live** also get a request. When step 2 opens, and again when step 3 opens, the UI calls `POST /looks` for every live app that has no stored request. This covers members coming through "Finish setup", apps connected in settings, and an earlier session. (My call.)
- **One request per app per onboarding.**
  - A second call for the same app returns the stored request.
  - Reconnecting an app after a disconnect does not re-request it.
- **Request text.** It is in `packages/schemas`, with one builder function per request. It asks for:
  - A read-only glance at that one app, using at most one or two read calls.
  - A single reply that is exactly one JSON object, with no greeting or other message before it:
    `{"app":"<id>","headline":"…","detail":"…","chat":{"title":"…","opener":"…"}}`
  - `chat: null` when nothing needs the member. The headline is then `"Nothing urgent"`.
  - `chat.title`: a short chat name.
  - `chat.opener`: the agent's first message in that chat, written to the member. It must be self-contained: it names the specific item (card, meeting, file) and what needs doing. In that chat the agent will only see its own opener, because its memory is per chat. (My call.)
- **Parallelism.** Requests in the one chat run one after another. Each is short and starts when its app connects. This is accepted.

### 2. Reading findings

- **A shared parser in `packages/schemas`, used by both the UI and the server.** For each agent message after a request, it extracts JSON objects that have an `app` field naming a live app. It is tolerant:
  - a bare object;
  - an object inside a code fence;
  - an object inside prose;
  - an object whose `app` sits inside a nested envelope, e.g. `payload.text` holding the JSON or holding text that contains it.
- **Validation.** It validates the fields: strings are trimmed and length-capped, and `chat` is null or `{title, opener}`. Malformed objects are ignored.
- **The newest valid object per app wins.**
- **When an app is done:** when its object arrives, or when the agent's turn for that app's request has ended. Turn matching is the same as today's rule: the turn names the request, or the request was absorbed into a turn that was already running.
- **An app whose turn ended without a valid object** shows "Nothing to report from <app>" and gets no chat.
- **Filler, prose and envelopes never show** as card text.
- **The first-look screen** shows a card per live app with a placeholder until that app is done, then `headline` and `detail`.
  - The 90 s patience note and the 10-minute give-up stay. After give-up, unfinished apps show "Nothing to report from <app>".
  - The old single-kickoff path and its fallback "Here's what I found" card are removed.
  - Cards are text only: no action buttons and no "✓ On it" handover, because the finding chats don't exist yet at that point. (My call.)
  - The 90 s patience note and the 10-minute give-up count from each app's own request time. (My call.)
  - The "Or ask <agent> anything…" box posts to the main chat, as today.

### 3. The starter canvas

- **New route `POST /api/onboarding/canvas`.** Every way of finishing onboarding calls it, not only "Start chatting": the Ask box, "Help me plan my first week" and "Skip for now" too. Members finishing through "Finish setup" get it as well. Closing the setup layer with × or Escape doesn't finish onboarding, so it doesn't call it. (My call.)
  - It is idempotent: the canvas id is stored and returned on repeat calls.
  - The server reads the findings itself through the engine HTTP API, from the working chat's events, using the shared parser. It does not trust the browser's copy.
- **For each app whose newest object has a `chat`:**
  - Create a private chat owned by the member, with the agent as a participant, named `chat.title`.
  - Post `chat.opener` as the agent's first message, using Nest's service identity (the engine runner token, already used for canvas chat access) with source `agent:<name>`. The engine keeps that source for the runner token, and the agent doesn't react to its own message.
  - Each finding chat gets a metadata marker (owner + app), so a lost create response is recovered, not duplicated.
  - Without a runner token, finding chats are skipped. (My call.)
  - Store the created chat ids so a retry doesn't duplicate them.
- **The canvas itself** is created only when the canvas is on. It is created even with no findings, holding just the main chat, and even when the member already owns canvases. (My call.)
  - It is a private canvas owned by the member, named `<First name>'s canvas`.
  - It has one area, `Me & <agent>`, holding the main chat card first, then the finding chats, in the order the apps were connected.
- **The answer** is `{ canvasId | null, mainChannelId, chatIds }`.
  - The UI then finishes onboarding as today, and opens `?view=canvas&canvas=<id>&chat=<main>` when `canvasId` is set, else the main chat.
  - The finding chats are in the member's chat list either way.
- **Failures.** If any part fails (the engine refuses, the canvas store errors), the route still answers what it managed, and the UI falls back to opening the main chat. "Start chatting" never strands the member.
  - Chats already created are kept.
  - A failed opener post is retried on the next call.
- **Then**, if every requested app is done, the working chat is deleted.
- **Looks still running (user decision, 2026-12-15: fill in on the next visit).**
  - "Start chatting" never waits. It builds the canvas from the findings that are ready, and keeps the working chat while any requested app isn't done yet.
  - On each later visit, the existing per-visit call (`GET /api/onboarding/summary`, the same place as the app-access renewal) finishes the job, in a try/catch that never fails the summary:
    - It reads the working chat.
    - It creates a finding chat and posts its opener for each late finding, and adds it to the canvas area.
    - Once every requested app is done, or 10 minutes have passed since the newest request, it deletes the working chat.
  - It runs only for members with a stored canvas or finish and a working chat still present, so other visits do no engine calls.
  - Late chats appear on the next load, not instantly.

### 4. Data

- **New migration `027_onboarding_looks.sql`:**
  - `product_onboarding` gains `look_channel_id TEXT` and `canvas_id TEXT`.
  - New table `product_onboarding_looks(owner_id, app, request_id, chat_channel_id, opener_posted_at, created_at, PRIMARY KEY(owner_id, app))`.
  - Mirror the types in `packages/schemas`.

## Approaches considered

1. **Chosen: one working chat, a JSON request per app at connect time, and a canvas built from the JSON at "Start chatting".**
   - The looks start early.
   - The answers are machine-readable.
   - No chats exist until there's something to talk about.
   - The chats are named after real findings.
2. **One chat per app, with the look running inside it.** Rejected by the user. It creates a chat per app even when there's nothing to talk about, and leaves the agent's raw request text in those chats. Its gain is running looks in parallel.
3. **The current single request on the first-look screen, with a better parser.** Rejected: it doesn't fix the slowness.

## Constraints

- **Boundaries.**
  - `apps/api` talks to the engine only via HTTP (`packages/orgops-client`), with no engine DB reads.
  - Never edit `vendor/orgops`.
  - Product state lives in `packages/db` with a numbered migration.
  - Product types live in `packages/schemas`.
- **Posting as the agent** uses Nest's service identity. The text is the agent's own opener from its JSON; Nest never invents agent text.
- **Styling and motion** follow the current Nest UI: transform/opacity only, with reduced motion respected.
- **Docs.** `docs/SPEC.md` and `docs/PERSONAL_AGENTS.md` are updated to match.

## Left to the builder

- Card positions and sizes inside the area, using the existing card-size defaults.
- Exact request wording within the rules above, and the field length caps.
- The canvas name fallback when the member's display name is missing (e.g. `My canvas`).
- Whether `POST /looks` for a non-live or unknown app answers 400 or 404.

## Addendum, 2026-12-15: parallel looks (user decision after testing)

Testing showed each look took about 2 minutes. Looks also queued behind each other in the single working chat, because the engine runs one agent turn per chat. Four apps took over 6 minutes, and "Start chatting" had only Trello.

Of the agent's time on one look, most went to finding a way into the app: listing skills, reading skill files, and a `trello-cli` skill that hung for 45 s. The real reads came after that. The agent also read more than it needed to.

The user chose per-app working chats plus an exact tool hint. This replaces decision 1 ("one working chat"):

- **Each requested app gets its own hidden working chat.**
  - Name: `First look at <app name> with <agent name>`. Agent names are unique, so the chat name is unique.
  - Marker: `{ nestFirstLook: <setup row id>, app: <app id> }`.
  - The agent is subscribed. Its turns run in parallel because the engine loops per channel.
  - The chat is hidden from every chat list, as before.
- **Cleanup is per app.** An app's working chat is deleted once that app is done: its JSON arrived, its turn ended, or its 10-minute give-up passed. Later requests don't hold it open.
- **The request names the way in.**
  - It names the `nest-connections` skill's `execute` command.
  - It names the member's connection id for that app, and the read tools granted for it.
  - It says to call `execute` directly, without `list`, `schema` or other app skills.
  - It caps the work at two calls.
- **Storage.**
  - Migration 028 adds `channel_id` to `product_onboarding_looks`.
  - The catch-up gate becomes "some look row still has a working chat".
  - `product_onboarding.look_channel_id` is no longer used.
