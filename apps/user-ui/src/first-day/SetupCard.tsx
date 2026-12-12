import type { CSSProperties } from "react";
import { avatarSource } from "../components/AgentAvatar";
import "./setup-card.css";

export type SetupCardProps = {
  /** The member's personal agent, or null before it exists ("Finish setting up Nest"). */
  agentName: string | null;
  /** The agent's engine icon ("<character>[:<colour>]"). */
  agentIcon: string | null;
  /** The desktop icon rail: only the avatar, with a dot and a tooltip. */
  collapsed: boolean;
  onOpen: () => void;
};

function SetupPicture({ agentName, agentIcon }: Pick<SetupCardProps, "agentName" | "agentIcon">) {
  const base = import.meta.env.BASE_URL;
  return <span className="setup-card-picture" aria-hidden="true">
    {agentName
      ? <img src={`${base}${avatarSource(agentIcon, agentName)}`} width={36} height={36} alt="" decoding="async" />
      : <span className="setup-card-icon" style={{ "--setup-card-icon": `url("${base}design/dashboard/settings.svg")` } as CSSProperties} />}
    <span className="setup-card-dot" />
  </span>;
}

/** The sidebar's "Finish setup" card. Self-contained so a sidebar layout can place it anywhere in its bottom slot. */
export function SetupCard({ agentName, agentIcon, collapsed, onOpen }: SetupCardProps) {
  if (collapsed) {
    return <button type="button" className="setup-card is-collapsed" aria-label="Finish setup" title="Finish setup" onClick={onOpen}>
      <SetupPicture agentName={agentName} agentIcon={agentIcon} />
    </button>;
  }
  return <section className="setup-card" aria-label="Finish setup">
    <SetupPicture agentName={agentName} agentIcon={agentIcon} />
    <p>Finish setting up {agentName ?? "Nest"}</p>
    <button type="button" className="setup-card-action" onClick={onOpen}>Finish setup</button>
  </section>;
}
