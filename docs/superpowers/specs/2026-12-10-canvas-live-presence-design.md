# Canvas live presence: cursors, faces and live moves

Status: approved 2026-12-10 ("go ahead, build it"). Ships with the Switchyard canvas PR (#96).

## Intent

People who share a canvas should feel they are on it together, as in Figma or Miro:
see who else is there, where they are pointing, and cards and areas moving under
their cursor while they drag. Today a shared canvas syncs by polling every 5 s and
shows only who it is shared with (membership), never who is looking at it.

This drops non-goal 2 of the [canvas design](2026-11-08-switchyard-canvas-design.md)
("real-time multiplayer editing of the canvas layout") and its call 7 ("shared
canvases sync by refresh and versioning in Phase 1, not live multiplayer").

## Goals

1. **Cursors:** everyone on the same canvas sees the others' pointers with a name tag
   and a per-person colour. Viewers' cursors show too. Touch devices send no cursor
   but see everyone else's.
2. **Faces:** the top bar shows who is on the canvas right now. Clicking a face moves
   the view to where that person is (their cursor, else the centre of their view).
3. **Live moves:** card moves, card resizes, area moves (with the cards and areas
   inside) and area resizes stream while they happen; everyone else sees them glide.
4. **One hand per item:** while someone holds a card or area, it is outlined in their
   colour with their name, and nobody else can grab it until they let go.
5. **Instant refresh:** after any saved canvas change, every other open copy of that
   canvas reloads its board at once instead of within 5 s.

## Non-goals

- Live editing of text (area titles, context notes); they still save and then refresh.
- Live link drags, face drags, drawing a new area or loose-chat drops: they show only
  the cursor, and appear for others when saved.
- Presence across canvases or in regular chats; "who is online" anywhere else in Nest.
- Several API processes. Nest runs one API process; presence lives in its memory.

## Anti-goals

- Presence must never leak a chat: messages carry positions, item ids already on the
  board and the person's name, never card titles or contents.
- Presence must never become the source of truth: nothing it carries is stored; every
  saved change still goes through the existing versioned HTTP routes.
- A broken or blocked live connection must leave the canvas working exactly as today
  (5 s sync, optimistic writes, conflict refresh).

## Constraints

- No engine changes (`vendor/orgops` untouched). No new database tables or migrations.
- Behind the existing canvas flag (`NEST_ENABLE_CANVAS`).
- `/ws/*` already reaches the API through the dev proxy, Caddy (`deploy/native/Caddyfile`)
  and the Docker HAProxy (`path_beg /ws`).

## Approaches considered

1. **Cursors and faces only:** moves arrive by the 5 s sync; cards jump long after the
   cursor that dragged them. Rejected: looks broken next to live cursors.
2. **Cursors, faces and instant refresh:** cards jump on release. Smaller, but the
   person preferred the Figma/Miro feel.
3. **Full live moves (chosen):** stream the in-progress drag, as Figma and Miro do,
   and keep saving on release. Performance is handled by throttling (about 20 messages
   a second per person, only while the pointer moves, under 200 bytes each) and by
   rendering only the moving item.

## Design

### Server (apps/api)

- **Endpoint:** `GET /ws/canvases/:canvasId` upgrades to a WebSocket. The existing
  upgrade listener dispatches this path to the presence hub; `/ws` and runner paths
  keep going to the engine.
- **Admission:** the canvas flag is on; the session cookie names a person
  (`orgops.currentHuman`) who has finished password setup; the person can read the
  canvas (`store.canvases.get`); and the `Origin` header, when present, has the same
  host as the request's `Host`. Otherwise the upgrade answers 401, 403 or 404 and
  closes.
- **Hub:** in-memory, per canvas: the connections, each with its person, role,
  colour, last cursor, last view and current hold. Payloads at most 2 KB; at most
  40 messages per second per connection (extra ones are dropped); at most 50
  connections per canvas.
- **Messages from the browser** (validated; numbers finite and within ±1,000,000;
  ids at most 100 characters):
  - `cursor {x, y}` or `cursor {x: null}` (left the canvas), in canvas units;
  - `view {cx, cy, zoom}`: the centre of the person's view;
  - `hold {target: {kind: 'card' | 'area', id}, dx?, dy?, w?, h?}` and `hold null`.
    Viewers cannot hold. A hold on an item someone else holds is answered with
    `denied {target}` and not relayed.
- **Messages to the browser:** `hello {you, peers}` on join; `join {peer}`;
  `leave {id}`; `cursor`, `view` and `hold` with the connection id; `denied`;
  `changed`. A peer is `{id, humanId, name, colour, role, cursor, view, hold}`.
- **Changed:** a middleware on `/api/canvases/:id` and `/api/canvases/:id/*` sends
  `changed` to every connection on that canvas after any successful non-GET request.
  It also re-checks each connection's access then, and every 30 s, and closes
  connections that lost it (canvas deleted or unshared).
- **Leaving:** a closed connection's hold ends; others get `leave`.
- **Colour:** picked from a fixed palette of 8 by a hash of the person's id, so a
  person keeps their colour across canvases and tabs.

### Browser (apps/user-ui)

- **Presence client** (`canvas/presence.ts`): one connection per open canvas, to
  `wsUrl() + '/canvases/' + id`; reconnects with backoff (1 s doubling to 30 s);
  sends cursor and hold updates at most every 50 ms (the last one always goes);
  sends the view after it settles (250 ms). Exposes a subscribable snapshot of the
  other peers (connections of the viewer's own person are left out) and callbacks
  for `changed` and `denied`.
- **Surface:** reports the pointer in canvas units and the current hold (from its
  existing preview: card move, card resize, area move, area resize). It merges
  remote holds into the same offsets and sizes its own drags use, so only the moving
  card or area re-renders. A press on an item someone else holds pans instead of
  grabbing. A `denied` answer cancels the local drag without saving.
- **Cursors:** a layer inside the canvas world draws each remote cursor (an arrow in
  the person's colour with a name tag) at constant screen size. Only this layer
  re-renders on cursor messages.
- **Held items:** cards and areas held by someone else get an outline in that
  person's colour and a small name tag.
- **Faces:** a `Here now` group in the top bar: up to 4 faces (initial on the
  person's colour), then `+N`; each face's tooltip and label say "{name} is here";
  clicking one moves the view to their cursor or view centre. Hidden when nobody
  else is on the canvas.
- **Changed:** triggers the board store's refresh (the existing etag makes an
  unchanged board cheap). The 5 s sync stays as the fallback.

### Docs

Update `docs/SPEC.md` (canvas section: the endpoint, messages, limits and UI) and the
canvas design's non-goal 2 and call 7.

## Left to the builder

The exact palette (it must read on both themes), CSS, component names, test
structure, and how the hub is wired through `createApp` and `server.ts`.
