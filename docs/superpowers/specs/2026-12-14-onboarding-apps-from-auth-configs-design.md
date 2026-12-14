# Onboarding apps from the configured auth configs

Approved 2026-12-14. Part of the first-day onboarding PR #137.

## Intent

The connect step should offer exactly the apps this instance supports: the keys of `NEST_COMPOSIO_AUTH_CONFIGS`. Today it shows a hand-written list instead.

- **Combined card.** "Gmail + Drive" says "One Google sign-in", but Gmail and Drive are separate auth configs with separate sign-ins.
- **Missing apps.** Configured keys without a catalogue entry, such as `googlecalendar` and `googlesheets`, are never offered.
- **Hidden weights.** The "N of 7 tools" counter adds up weights that don't match the cards on screen.

## Behaviour

- **One card per auth config key, in key order.** Each card is one toolkit with one sign-in.
- **Known toolkits** keep their hand-picked starting abilities. Gmail and Drive become separate cards with today's abilities, split by toolkit. New catalogue entries:
  - Google Calendar: see your events, find free time, create events.
  - Google Sheets: read sheets, update cells.
- **Fallback card** for any key without a catalogue entry:
  - **Name:** the provider's toolkit name.
  - **Logo:** the local logo, or the generic one if there isn't one.
  - **Subtitle:** generic.
  - **One ability:** "Read <name>". It grants the toolkit's tools that carry the provider's `readOnlyHint` tag.
  - **If the read-only tools can't be fetched,** the card is left out of that response rather than offered with no access, and the next request tries again.
  - **If the toolkit has no read-only tools,** the card is left out, and the toolkit is checked again after ten minutes (a ruling during the build, to avoid walking the provider on every request).
- **Counter:** "N of M apps plugged in", where M is the number of cards and N the number of live cards.
- **Connect step layout:** the card list gets more compact, so nine cards fit a laptop screen.
- **Routines** that needed `google` now need `gmail`.
- **First look** lists apps by toolkit id.

## Non-goals

- No change to how members connect, grant or revoke on the integrations page.
- No migration. App ids only live in the code and in a transient pending-return note.

## Approaches considered

1. **Chosen: catalogue keyed by toolkit, plus a server-built fallback.** It matches the integrations page, adding a key needs no code change, and the curated defaults stay where they exist.
2. **Fully dynamic cards from provider metadata.** Rejected: it loses the hand-picked defaults and copy for the apps people use most.
3. **Keep combined cards, filtered by keys.** Rejected: it keeps the false "one sign-in" promise and still hides configured apps.

## Decided

- The fallback grants read-only tools (user's choice).
- The Calendar and Sheets abilities above (user's choice).
- The work goes in PR #137 (user's choice).

## Left to the builder

- **Copy:** fallback subtitle wording, and Calendar and Sheets connected lines.
- **Spacing:** exact compact sizes for the cards.
