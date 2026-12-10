# Canvases page, workspace sharing and canvas access requests

Date: 2026-12-10. Status: approved by the user ("looks good, lets go") from the mockup
`~/Downloads/nest/latest/canvases-page-mockup.html` (five screens). Ships in PR #96
(`feat/switchyard-canvas`), before the pilot.

## Intent

Three problems surfaced while two people tested a shared canvas:

1. There is no way to find canvases. The only entry is the small switcher menu in the canvas
   top bar. People want a Figma-like page listing every canvas they can open.
2. Sharing only reaches chosen people. Owners want to open a canvas to the whole workspace.
3. A chat placed on a canvas someone cannot open still opens for them, on *their* canvas, as a
   "Plain chat · not on this canvas". The user's rule: **a chat opens on the canvas it belongs
   to.** If a chat needs you and you cannot open its canvas, you ask for access; when someone
   tags a person who cannot open the canvas, the tagger is asked whether to share it.

## Goals

- A Canvases page (left-rail item) with Recent, Yours, Shared with you and Workspace sections,
  search, sort, tiles with a mini-map, a list layout, live "here now" faces and a per-tile menu.
- A third visibility, **Everyone in the workspace**, with Can view or Can edit, plus chosen
  people with their own role on top.
- A chat opens on a canvas that holds it and that the person can open; otherwise a request
  page. Owners approve or decline requests from Needs you.
- A prompt after a message that mentions someone who cannot open the canvas.

## Non-goals

- Public links for people without an account (rejected: "workspace-wide").
- ~~Changing chat access.~~ Reversed by the user on 2026-12-10: canvas access now opens the
  chats on it. See "Canvas access opens its chats" below.
- Teams or groups as share targets.
- Stored thumbnails (images). The mini-map is drawn from layout boxes.

## Anti-goals

- A request flow that lets anyone probe private canvases (names, owners, existence).
- The canvas showing a chat on a canvas it does not belong to (e.g. as a loose chat on your
  own canvas while it sits on a canvas you cannot open).
- Making the switcher unusable in a workspace with many workspace canvases.

## Approaches

The user chose **A** for the page:

- **A. Full page in the left rail with mini-map tiles** (chosen). Figma-like; needs a small
  "last opened" record for Recent and a layout summary for the mini-maps.
- B. Same page with plain tiles. Cheaper, less recognisable at a glance.
- C. A bigger switcher popover with sections. Smallest; not a page.

Workspace sharing had one sensible shape (Figma's "anyone at your company" plus invited
people). "Public" means everyone signed in to this Nest, not anonymous links (user's answer).

## Design

### Data (product DB, migration `023_canvas_workspace_access.sql`)

- `product_canvases.workspace_role TEXT NULL CHECK (workspace_role IN ('view','edit'))`.
  Set only when `visibility='workspace'`; `CanvasVisibility` becomes
  `'private' | 'shared' | 'workspace'`.
- `product_canvas_opens(human_id, canvas_id, opened_at, PRIMARY KEY(human_id, canvas_id))`,
  cascade on canvas delete. Drives Recent and "opened … ago".
- `product_canvas_access_requests(id, canvas_id, human_id, requested_by, role, note,
  channel_id, status, created_at, decided_at, decided_by)`. `status` is `pending`,
  `approved` or `declined`; `role` is what was asked (`view`/`edit`). At most one pending
  request per (canvas, human): a repeat updates it. `requested_by` differs from `human_id`
  when an editor asks the owner on someone's behalf. Cascade on canvas delete.
- Audit: `audit.canvas.shared` gains `workspaceRole`; new `audit.canvas.access.requested`
  and `audit.canvas.access.decided` (ids and roles only, never the note).

### Access rule

A person's role on a canvas is: `owner` if they own it; otherwise the higher of their member
role and, when `visibility='workspace'`, the workspace role (`edit` beats `view`); otherwise
none. Every existing check (`get`, `access`, presence admission and audit, board reads,
writes) goes through this one rule, so workspace canvases need no other route changes.
`list` also returns `source: 'owner' | 'member' | 'workspace'` and `openedAt`.

Sharing (`PUT /api/canvases/:id/members`) takes `{visibility, workspaceRole?, members,
version}`. Members are allowed for `shared` and `workspace`; `workspaceRole` is required for
`workspace` and rejected otherwise. Going back to private clears members and the workspace
role. Approving a request adds or raises a member row; it never lowers anyone.

### Canvases page

- Route: `?view=canvases`. The left rail's canvas item opens it (as in the mockup); opening a
  tile goes to `?view=canvas&canvas=<id>` as today. The canvas switcher gains "All canvases".
- `GET /api/canvases/overview` returns each canvas the person can open with: id, name, owner
  id, visibility, role, source, updatedAt, openedAt, a layout summary (areas `{x,y,w,h,tint}`
  up to 40, cards `{x,y,w,h}` up to 120, the rest dropped) and `here` (distinct human ids
  connected to its presence right now, the viewer excluded, at most 5, plus a count).
  Layout boxes only: no titles, no chat ids.
- Opening a canvas records `POST /api/canvases/:id/opened` (upsert, rate-limited to once a
  minute per person and canvas in the store).
- Sections: Recent (opened, newest first), Yours (owner), Shared with you (member, not
  owner), Workspace (`visibility='workspace'`, including ones you also have as a member).
  Counts per section. Search filters by name; sort by last opened, last edited or name. Tiles
  or list layout, remembered per browser. Empty states as in the mockup.
- Tile menu: Open, Open in new tab, Copy link; owner adds Rename, Share…, Delete. ("Duplicate"
  in the mockup is out of scope for this PR; the item is not shown.)
- Pending requests on canvases the viewer owns show in the sidebar with a Review link to
  Needs you.
- The switcher keeps listing owner and member canvases, and workspace canvases only once
  the person has opened them, so it stays short.
- Phone: sections become a horizontal chip row; tiles one per row (mockup mobile view).

### Share dialog

Third option "Everyone in the workspace" with a Can view / Can edit select; the people list
stays visible for `shared` and `workspace`; the explanatory line follows the choice (mockup
screen 2). The dialog fetches `/api/humans` when it opens, so people invited after the app
loaded appear (fixes "There is no one else to share with yet" for new invitees). Pending
requests for this canvas show in the people list as "asked to view/edit".

### Where a chat opens

`GET /api/canvases/locate/:channelId` (the person must be able to see the chat) returns the
canvases that hold it, split into `open` (id, name, role) and `closed` (id, name, owner
name) for the ones the person cannot open. Names of closed canvases are revealed only to
members of a chat placed on them.

- Opening a chat (Needs you, Loose chats, notification, `?chat=` link) on canvas A:
  1. On A: open it there.
  2. Else on an open canvas: switch to it (the most recently opened) and open the chat.
  3. Else on a closed canvas: show the request page for that canvas (mockup screen 4). With
     several, prefer one owned by the person who mentioned them, else the oldest placement.
  4. Else (on no canvas): open it as a loose chat, as today.
- The Loose chats drawer lists only chats on no canvas the person can open and on no closed
  canvas. Chats on other open canvases and on closed canvases leave the drawer; they stay
  reachable through Needs you, search and the chat list, which follow the rule above.
- The request page: who mentioned you, in which chat, on which canvas; optional note (up to
  500 characters); Ask to view / Ask to edit; Request access. Once requested it shows
  "Requested" and polls; on approval it opens the chat on the canvas; on decline it says so
  and allows asking again.

### Requests

- `POST /api/canvases/:id/access-requests` `{humanId?, role, note?, channelId}`. Allowed
  when the target (`humanId`, default the caller) cannot open the canvas, `channelId` is a
  card on that canvas, and the target is a member of that chat. When `humanId` is someone
  else, the caller must be able to edit the canvas (the editor "Ask the owner" path).
  Otherwise 404 (no existence leak). Rate-limited: 10 per person per hour.
- `GET /api/canvases/access-requests` lists pending requests on canvases the person owns,
  and the person's own requests with their status.
- `POST /api/canvases/access-requests/:id/decide` `{decision: 'edit' | 'view' | 'decline',
  version}` by the owner. Approving adds/raises the member row (and turns a private canvas
  into `shared`), bumps the version and notifies presence (`changed`).
- Needs you gains an `access` item for the owner (mockup screen 5), with Let them edit, Let
  them view and Decline. The requester sees the outcome on the request page and in Needs you
  as a one-time "admin let you view Forum Business" item.

### Mention prompt

After the person sends a message in a chat that is a card on the open canvas, the UI takes
the humans it mentions, and calls `POST /api/canvases/:id/reach {humanIds}` (anyone who can
open the canvas), which returns the ones who cannot open it. For each (once per person per
canvas per session): the owner sees "Share · can view / Share · can edit / Not now"
(shares directly via the members endpoint); an editor sees "Ask <owner> to share / Not now"
(creates a request on the person's behalf); a viewer sees nothing. The prompt never blocks
sending. Mentioned agents are ignored.

## Constraints

- Boundaries per AGENTS.md: product tables in `packages/db`, types in `packages/schemas`,
  no engine DB reads, nothing in `vendor/orgops`.
- Migration numbered `023`; schemas and docs (`docs/SPEC.md`, the canvas design's sharing
  section) updated with the API.
- The `switchyard.agent` setting and the stopped Switchyard agent are untouched.
- UI follows the mockup; tests colocated; browser scenarios for each screen.

## Calls made after the builder check (not discussed with the user)

1. **Scope of "a chat opens on its canvas".** It is a rule of the canvas view's routing: Needs
   you, Loose chats, canvas search, notifications and `?chat=` links on the canvas. Chat
   access belongs to the engine and is unchanged, so the Projects, Agents and Dashboard views
   still open a chat in their own panes, and a chat member can read the chat there. Nest
   cannot (and must not) withhold an engine chat from its member. The left rail keeps its
   current items; its canvas item opens the Canvases page (the mockup's rail labels were
   illustrative).
2. **Visible but not a member** (a public chat on a canvas the person cannot open). They
   cannot request access (requests need chat membership), so `locate` returns no closed
   canvases for them and the chat opens as a loose chat, as today. Rare; no name leaks.
3. **Workspace role as a floor.** The effective role is the higher one. Stored member roles
   are kept as set. In the Share dialog, while "Everyone in the workspace" is chosen, a
   member's options below the workspace role are disabled and read "Can edit (everyone
   can)"; switching back to "Shared with chosen people" restores the stored roles and the
   dialog says who would lose edit. Approving a request on a workspace canvas stores the
   member row as asked (never below the existing one).
4. Builder-decidable items noted by the check: a `seen_at` column on requests for the
   requester's one-time outcome item; migration 023 rebuilds `product_canvases` to widen
   the `visibility` CHECK (foreign keys off for the rebuild, as earlier migrations do); a
   mention of someone not in the chat gets no prompt (the chat's own invite flow comes
   first).

## Left to the builder

Component structure, polling interval of the request page (5 s is fine), exact copy where
the mockup has none, the rate-limit store, and how the chat composer hands its sent message
to the canvas (an `onSent` callback is the expected shape).

## Canvas access opens its chats (user decision, 2026-12-10)

While testing, the user saw a shared canvas full of locked "Private chat" cards and asked:
"when I share canvas it should give full access to everything". Their answers:

1. **Everyone who can open a canvas joins every chat on it**, with Can view and Can edit alike
   (the engine has no read-only membership; the canvas role still only governs the layout).
2. **Whoever owns the chat.** Nest adds people with its service identity (the engine runner
   token, which may manage any chat), so chats other people placed open up too. Placing a chat
   on a shared canvas shares it.
3. **Workspace canvases: people join when they open the canvas.** Chosen people join when the
   owner saves the sharing (and when a request is approved). Chats placed later join the
   canvas's chosen people and whoever is on the canvas right now; anyone else joins on their
   next open.
4. **Losing access asks the person who changes the sharing**: remove them from the chats they
   joined through this canvas, or keep them. Nobody is removed from a chat they created, or
   from a chat they were in before the canvas added them, or still reach through another
   canvas.

Data (migration `024_canvas_chat_grants.sql`): `product_canvas_chat_grants(canvas_id,
channel_id, human_id, added, created_at)`, one row per person and chat a canvas handled:
`added` is 1 when Nest added them, 0 when they were already in. A handled pair is never joined
again, so someone who left a chat, or was taken out, stays out (my call while building: without
it, opening the canvas would undo every removal). Only `added` rows drive the removal question.
A chat opens only while its placer is still in it (owner or member; seeing it through a viewer
share, a team or a public chat does not count), so the service token never hands out membership
the placer lacks (final review). The owner also joins chats editors place on their canvas. Deleting a canvas keeps people in
its chats. Without a service token configured, Nest joins people only to chats the sharer can
manage. The Share dialog's note now reads "Everyone who can open this canvas joins every chat
on it."
