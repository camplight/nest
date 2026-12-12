import { useEffect, useRef, useState } from "react";
import {
  AGENT_COLORS,
  AgentCharacterSchema,
  agentColorHex,
  agentIcon,
  isCustomColor,
  type AgentCharacter,
  type AgentColor,
} from "@nest/schemas";
import { AvatarImage } from "../components/AgentAvatar";
import { createTrailingCommit } from "./look-commit";
import { pickCharacter, pickColor, previewColor, type Look } from "./look-state";

const MASCOTS = AgentCharacterSchema.options;
/** Dragging in the native picker fires per tick; each commit recolours every mascot, so commits trail. */
const CUSTOM_COMMIT_MS = 120;

export function LookPortrait({ character, color, size }: { character: AgentCharacter; color: AgentColor; size: number }) {
  return <span className="agent-portrait" aria-hidden="true" style={{ width: size, height: size }}>
    <AvatarImage icon={agentIcon(character, color)} name={character} size={size} />
  </span>;
}

/** The seventh swatch: a visually hidden native colour input inside a label styled as a swatch. */
function CustomSwatch({ look, onLook }: { look: Look; onLook: (next: Look) => void }) {
  const custom = isCustomColor(look.color);
  const [live, setLive] = useState(agentColorHex(look.color));
  const latest = useRef({ look, onLook });
  latest.current = { look, onLook };
  const commit = useRef(createTrailingCommit<AgentColor>(value => latest.current.onLook(pickColor(latest.current.look, value)), CUSTOM_COMMIT_MS));
  useEffect(() => { if (!commit.current.hasPending()) setLive(agentColorHex(look.color)); }, [look.color]);
  useEffect(() => commit.current.flush, []);

  // Never disabled while a save runs: that would close the open native picker mid-drag.
  return <label className="first-day-custom-swatch" title="Custom colour" data-pressed={custom ? "true" : "false"}
    style={custom ? { background: live } : undefined}>
    <input type="color" className="first-day-visually-hidden" aria-label="Custom colour" value={live}
      aria-describedby={custom ? "first-day-custom-selected" : undefined}
      onChange={event => { const value = event.target.value.toLowerCase() as AgentColor; setLive(value); commit.current.push(value); }}
      onBlur={commit.current.flush} />
    {custom ? <span id="first-day-custom-selected" className="first-day-visually-hidden">Selected</span> : null}
  </label>;
}

/** The mascot and colour pickers, shared by step 1 and the agent's Appearance setting. */
export function LookPickers({ look, busy, onLook }: { look: Look; busy: boolean; onLook: (next: Look) => void }) {
  return <>
    <fieldset className="first-day-picker">
      <legend>Choose a mascot</legend>
      <div className="first-day-mascots">
        {MASCOTS.map((id, index) => <button key={id} type="button" aria-label={`Mascot ${index + 1}`} aria-pressed={look.character === id} disabled={busy} onClick={() => onLook(pickCharacter(look, id))}>
          <LookPortrait character={id} color={previewColor(look, id)} size={52} />
        </button>)}
      </div>
    </fieldset>
    <fieldset className="first-day-picker">
      <legend>Choose a colour</legend>
      <div className="first-day-swatches">
        {AGENT_COLORS.map(swatch => <button key={swatch.id} type="button" aria-label={swatch.label} title={swatch.label} aria-pressed={look.color === swatch.id} disabled={busy}
          style={{ background: swatch.hex }} onClick={() => onLook(pickColor(look, swatch.id))} />)}
        <CustomSwatch look={look} onLook={onLook} />
      </div>
    </fieldset>
  </>;
}
