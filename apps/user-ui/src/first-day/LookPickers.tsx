import {
  AGENT_COLORS,
  AgentCharacterSchema,
  agentIcon,
  type AgentCharacter,
  type AgentColor,
} from "@nest/schemas";
import { avatarSource } from "../components/AgentAvatar";

const MASCOTS = AgentCharacterSchema.options;

export function LookPortrait({ character, color, size }: { character: AgentCharacter; color: AgentColor; size: number }) {
  return <span className="agent-portrait" aria-hidden="true" style={{ width: size, height: size }}>
    <img src={`${import.meta.env.BASE_URL}${avatarSource(agentIcon(character, color), character)}`} width={size} height={size} alt="" decoding="async" />
  </span>;
}

/** The mascot and colour pickers, shared by step 1 and the agent's Appearance setting. */
export function LookPickers({ character, color, busy, onCharacter, onColor }: {
  character: AgentCharacter;
  color: AgentColor;
  busy: boolean;
  onCharacter: (character: AgentCharacter) => void;
  onColor: (color: AgentColor) => void;
}) {
  return <>
    <fieldset className="first-day-picker">
      <legend>Choose a mascot</legend>
      <div className="first-day-mascots">
        {MASCOTS.map((id, index) => <button key={id} type="button" aria-label={`Mascot ${index + 1}`} aria-pressed={character === id} disabled={busy} onClick={() => onCharacter(id)}>
          <LookPortrait character={id} color={color} size={52} />
        </button>)}
      </div>
    </fieldset>
    <fieldset className="first-day-picker">
      <legend>Choose a colour</legend>
      <div className="first-day-swatches">
        {AGENT_COLORS.map(swatch => <button key={swatch.id} type="button" aria-label={swatch.label} title={swatch.label} aria-pressed={color === swatch.id} disabled={busy}
          style={{ background: swatch.hex }} onClick={() => onColor(swatch.id)} />)}
      </div>
    </fieldset>
  </>;
}
