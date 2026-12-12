# Resizable canvas chat cards

## Intent

The person asked for chat cards (and the Loose chats drawer, a separate change) to be resizable, and chose width and
height. A bigger card shows more of a busy chat at a glance; a narrower one saves room.

## Behaviour

- Editors resize a card from a grip in its bottom-right corner (hover or focus shows it; hidden at compact zoom and for
  view-only members). It follows the pointer at the canvas zoom; the size is saved on release as one card patch.
- The size is saved on the board for everyone, like card width already was: width 200–640, height 200–900.
- A double-click on the grip returns the card to 280 wide with no saved height (content-fitted, as before).
- A sized card keeps its height and clips to it: the participant rows take the room left (as many as the measured list
  fits, keeping room for `+N more`), and the footer stays at the bottom.
- Area membership uses a default-size card's centre from its top-left (`cardCentre` in `@nest/schemas`, x + 140,
  y + 80), so a resize never moves a chat into or out of an area. (Review fix: the first build used x + w/2.)

## Approaches

1. **Saved on the board (chosen).** A nullable `h` column (product migration 022), `h` on the card patch (left out
   keeps, null clears), the board carries it. Shared like position and width.
2. **Per browser, like chat windows.** No migration, but cards are shared board objects and their width is already
   shared; per-person heights would make the board look different for each viewer. Rejected.

## Deviation

The mock has no card resize. The person asked for it on 2026-12-09.
