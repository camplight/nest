# Resizable Loose chats drawer

## Intent

The person asked for the Loose chats drawer to be resizable, alongside the chat cards, so a long list of loose chats can
take more room (or less).

## Behaviour

- A grip in the drawer's bottom-right corner (hover or focus shows it), like the chat windows' grip.
- Width 300–640 px, height 240–2,000 px, each capped by the room the drawer has (beside the tool rail, above the tray).
- The size is remembered in this browser (`localStorage`, `nest.canvas.looseDrawer.size`); a double-click on the grip
  forgets it and the drawer is 370 px wide and content-fitted again.
- Phones keep the screen-width drawer with no grip.

## Approaches

1. **Per browser (chosen).** The drawer is the person's own chrome, not part of the shared board.
2. **A product setting per person.** Follows them across devices, but needs an API and storage for a layout preference.
   Not worth it for this.
