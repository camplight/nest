# Chat filter button

## Intent

The participant filter (`Everyone`, then one chip per person or agent) took a whole row,
often two, above the messages of every canvas chat with three or more participants. It is
not used often, so it shouldn't cost that space. Its options now open from a button.

## Decisions (agreed with the user, 2026-12-11)

- **The button:** a funnel icon button, "Filter messages", on the chat's title row. It
  sits in the header slot after the clock and Connect, before Huddle, and appears only
  when the filter would have shown.
- **The options:** pressing it opens "Show messages from" below it: `Everyone`, then each
  person or agent with their avatar. People with nothing loaded are greyed out and
  disabled. Choosing one closes the options.
  - Escape closes them and returns focus to the button.
  - A press elsewhere closes them without moving focus.
- **While a filter is on:**
  - The funnel is filled, the same as a pressed header icon.
  - One thin line above the messages reads `Only {name} · Show everyone`, so a short thread
    never looks like lost messages. It goes away with `Everyone`.
- **Passive windows:** they show the same button in the same place. Pressing it makes the
  window active and opens the options there, the same as the passive clock, Connect and More.
- **Unchanged:** the filtering rules (`filter-participant.ts`) and the Apps here filter in
  the Setup line.

## Approaches considered

1. **Chips row, made smaller.** Rejected: it still uses a row in every chat.
2. **An item in the More menu.** Rejected: it's harder to find, and the menu has no room to
   show that a filter is on.
3. **A header button with options and a one-line "Only {name}" notice.** Chosen.

## Builder's calls

- **Popover pattern:** the options reuse the canvas More menu's dropdown styles
  (`.canvas-chat-menu`), anchored under the button.
  - Its own small listener closes it on Escape and on a press outside.
  - On phones, where the header icons sit at the left, it opens to the right.
- **Hold for the Huddle icon:** the header slot can now hold the Filter before the Huddle
  button arrives. The hold that keeps the Huddle icon's spot now waits for the Huddle button
  itself, not for an empty slot.
