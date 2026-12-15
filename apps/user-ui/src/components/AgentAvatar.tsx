import { createContext, useContext, useEffect, useState } from "react";
import { isCustomColor, parseAgentIcon } from "@nest/schemas";
import { cachedRecolour, recolouredAvatar } from "./avatar-recolour";
import "./agent-avatar.css";

// Figma's original character identities. This is presentation only: it never
// changes an agent's name, role, instructions, or engine configuration.
const characters = ["puff", "moss", "muff", "pom", "pip"] as const;
type Character = typeof characters[number];
const aliases: Record<string, Character> = {
  strategy: "puff", strategist: "puff",
  research: "moss", researcher: "moss",
  product: "muff",
  design: "pom", designer: "pom",
  engineering: "pip", engineer: "pip", developer: "pip", builder: "pip", nestsystem: "pip",
};

export function agentCharacter(name: string): Character {
  const normalized = name.trim().toLowerCase();
  const words = name.trim().replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
  // Named characters take precedence over role-like names.
  const named = characters.find(character => words.includes(character));
  if (named) return named;
  const role = words.find(word => Object.hasOwn(aliases, word));
  if (role) return aliases[role];
  // Stable across list ordering, views, sessions and machines. No random avatars.
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return characters[hash % characters.length];
}

const AvatarChoices = createContext<Record<string, string | null | undefined>>({});
export const AgentAvatarChoices = AvatarChoices.Provider;

// Path under design/avatars/ (no base URL). The engine icon is "<character>[:<colour>]";
// anything unparseable falls back to the name-derived character.
export function avatarSource(choice: string | null | undefined, name: string): string {
  const parsed = parseAgentIcon(choice);
  if (!parsed) return `design/avatars/${agentCharacter(name)}.png`;
  // A custom colour starts from the lime render; useAvatarSrc recolours it.
  const color = parsed.color && isCustomColor(parsed.color) ? "lime" : parsed.color;
  return `design/avatars/${parsed.character}${color ? `-${color}` : ""}.png`;
}

/** The last recolour this hook resolved: for which icon key and character, and the image it gave. */
export type ResolvedRecolour = { key: string; character: string; src: string };

/**
 * Which image a custom-colour avatar shows. The resolved image for this key, else one already cached; while a
 * new colour builds, the last image resolved for the same character, so the picture never blinks back to lime
 * between colours. Lime (`staticSrc`) only until something has resolved for that character.
 */
export function pickAvatarSrc(want: { key: string; character: string; staticSrc: string; cached?: string | null }, last: ResolvedRecolour | null): string {
  if (last?.key === want.key) return last.src;
  if (want.cached) return want.cached;
  return last?.character === want.character ? last.src : want.staticSrc;
}

/**
 * The image URL for an agent icon. Presets resolve statically. A custom colour shows the lime render on a
 * first load, then the recoloured data URL; if recolouring fails, the plain art. A later colour for the same
 * character keeps the previous picture until its own recolour is ready.
 */
export function useAvatarSrc(icon: string | null | undefined, name: string): string {
  const base = import.meta.env.BASE_URL;
  const staticSrc = `${base}${avatarSource(icon, name)}`;
  const parsed = parseAgentIcon(icon);
  const hex = parsed?.color && isCustomColor(parsed.color) ? parsed.color : null;
  const character = parsed?.character ?? null;
  const key = hex && character ? `${character}:${hex}` : null;
  const [result, setResult] = useState<ResolvedRecolour | null>(null);
  useEffect(() => {
    if (!key || !hex || !character) return;
    let current = true;
    recolouredAvatar(character, hex).then(
      (src) => { if (current) setResult({ key, character, src }); },
      () => { if (current) setResult({ key, character, src: `${base}design/avatars/${character}.png` }); },
    );
    return () => { current = false; };
  }, [key, hex, character, base]);
  if (!key || !hex || !character) return staticSrc;
  return pickAvatarSrc({ key, character, staticSrc, cached: cachedRecolour(character, hex) }, result);
}

/** A decorative avatar picture for an engine icon string. */
export function AvatarImage({ icon, name, size }: { icon: string | null | undefined; name: string; size: number }) {
  return <img src={useAvatarSrc(icon, name)} width={size} height={size} alt="" decoding="async" />;
}

export function AgentAvatar({ name, size = 48 }: { name: string; size?: number }) {
  const choice = useContext(AvatarChoices)[name];
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const src = useAvatarSrc(choice, name);
  // Adjacent UI supplies the agent's accessible name; the portrait is decorative.
  return <span className="agent-portrait" aria-hidden="true" style={{ width: size, height: size }}>
    {failedSource === src ? <span>{name.trim().slice(0, 2).toUpperCase() || "AI"}</span> :
      <img src={src} width={size} height={size} alt="" decoding="async" onError={() => setFailedSource(src)} />}
  </span>;
}
