import { MASCOT_DEFAULT_COLORS, type AgentCharacter, type AgentColor } from "@nest/schemas";

/** The mascot and colour a member is choosing; `colorPicked` once the colour was chosen on purpose or stored. */
export type Look = { character: AgentCharacter; color: AgentColor; colorPicked: boolean };

/** A stored colour counts as picked; without one the mascot's own default shows. Nothing at all is puff + lime. */
export function initialLook(character?: AgentCharacter | null, color?: AgentColor | null): Look {
  const chosen = character ?? "puff";
  return color ? { character: chosen, color, colorPicked: true } : { character: chosen, color: MASCOT_DEFAULT_COLORS[chosen], colorPicked: false };
}

/** Choosing a mascot takes its default colour, unless a colour was picked on purpose. */
export function pickCharacter(look: Look, character: AgentCharacter): Look {
  return { ...look, character, color: look.colorPicked ? look.color : MASCOT_DEFAULT_COLORS[character] };
}

export function pickColor(look: Look, color: AgentColor): Look {
  return { ...look, color, colorPicked: true };
}

/** The colour a mascot button previews: the picked colour on every mascot, else each mascot's default. */
export function previewColor(look: Look, character: AgentCharacter): AgentColor {
  return look.colorPicked ? look.color : MASCOT_DEFAULT_COLORS[character];
}
