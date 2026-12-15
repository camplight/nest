import type {Channel, ChannelParticipant} from "./types";

const DIRECT_CHANNEL_KINDS = new Set(["HUMAN_AGENT_DM", "AGENT_AGENT_DM", "DIRECT_GROUP"]);

export function normalizedSubscriberType(participant: ChannelParticipant) {
  return participant.subscriberType.trim().toUpperCase();
}

export function isDirectChannel(channel?: Channel | null) {
  return Boolean(channel?.kind && DIRECT_CHANNEL_KINDS.has(channel.kind.toUpperCase()));
}

export function isHumanAgentDirectChannel(channel?: Channel | null) {
  return channel?.kind?.toUpperCase() === "HUMAN_AGENT_DM";
}

export function channelHasHumanParticipant(channel: Channel, humanId: string) {
  return (channel.participants ?? []).some(
    (participant) =>
      normalizedSubscriberType(participant) === "HUMAN" && participant.subscriberId === humanId
  );
}

export function isLifecycleChannel(channel: Channel) {
  return channel.name.toLowerCase().startsWith("agent.lifecycle.");
}

export function lifecycleAgentName(channel: Channel) {
  return channel.name.slice("agent.lifecycle.".length) || channel.name;
}

export function participantDisplayName(participant: ChannelParticipant, currentUsername?: string) {
  if (
    normalizedSubscriberType(participant) === "HUMAN" &&
    currentUsername &&
    participant.subscriberId === currentUsername
  ) {
    return "you";
  }
  return participant.subscriberId || participant.subscriberType || "participant";
}

/**
 * The agent a personal agent chat (metadata `nestPersonalAgent`; engine name `nest-personal-<uuid>`) is shown as. Other
 * agents may join it, and the engine lists participants by name, so the caller's own personal agent (`personalAgent`)
 * wins when it is in the chat; otherwise the first agent stands in.
 */
export function personalChatAgentName(channel?: Channel | null, personalAgent?: string | null) {
  if (!channel?.metadata?.nestPersonalAgent) return null;
  const agents = (channel.participants ?? [])
    .filter((participant) => normalizedSubscriberType(participant) === "AGENT")
    .map((participant) => participant.subscriberId);
  return (personalAgent && agents.includes(personalAgent) ? personalAgent : agents[0]) || null;
}

/** `personalAgent`: the signed-in member's own personal agent, when known (see personalChatAgentName). */
export function channelDisplayName(channel?: Channel | null, currentUsername?: string, personalAgent?: string | null) {
  if (!channel) return "Select a channel";
  if (isLifecycleChannel(channel)) return lifecycleAgentName(channel);
  const personalChatAgent = personalChatAgentName(channel, personalAgent);
  if (personalChatAgent) return personalChatAgent;
  if (!isDirectChannel(channel)) return channel.name;

  const participants = channel.participants ?? [];
  const visibleParticipants = participants.filter(
    (participant) =>
      normalizedSubscriberType(participant) !== "HUMAN" || participant.subscriberId !== currentUsername
  );
  const names = (visibleParticipants.length > 0 ? visibleParticipants : participants).map((participant) =>
    participantDisplayName(participant, currentUsername)
  );

  if (channel.kind?.toUpperCase() === "HUMAN_AGENT_DM" && names[0]) return names[0];
  if (names.length > 0) return `Direct: ${names.join(", ")}`;
  return channel.name;
}

export function channelLabel(channel?: Channel | null, currentUsername?: string, personalAgent?: string | null) {
  if (!channel) return "Select a channel";
  return isDirectChannel(channel) || isLifecycleChannel(channel) || personalChatAgentName(channel)
    ? channelDisplayName(channel, currentUsername, personalAgent)
    : `# ${channel.name}`;
}

export function channelHasHumanShare(channel: Channel, humanId: string) {
  return (channel.shares ?? []).some(
    (share) => share.viewerType.trim().toUpperCase() === "HUMAN" && share.viewerId === humanId
  );
}

export function channelHasTeamParticipant(channel: Channel, teamIds: Set<string>) {
  return (channel.participants ?? []).some(
    (participant) =>
      normalizedSubscriberType(participant) === "TEAM" && teamIds.has(participant.subscriberId)
  );
}

/** A hidden chat in which onboarding asks the member's agent for a first look at one app (metadata `nestFirstLook`, plus `app`). */
export function isFirstLookWorkingChat(channel: Channel) {
  return Boolean(channel.metadata?.nestFirstLook);
}

export function channelVisibleToUserUi(
  channel: Channel,
  userId: string | null,
  username: string,
  viewerTeamIds: Set<string>
) {
  const isSharedToHuman = channelHasHumanShare(channel, username);
  if (isLifecycleChannel(channel)) return false;
  // The onboarding's first-look working chat holds raw requests and JSON answers; it is never one of the member's chats.
  if (isFirstLookWorkingChat(channel)) return false;
  if (isHumanAgentDirectChannel(channel)) {
    return channelHasHumanParticipant(channel, username) || isSharedToHuman;
  }
  if (isDirectChannel(channel)) {
    return channelHasHumanParticipant(channel, username) || isSharedToHuman;
  }
  if (channel.visibility !== "PRIVATE") return true;
  if (Boolean(userId && channel.ownerHumanId === userId)) return true;
  if (channelHasHumanParticipant(channel, username)) return true;
  if (channelHasTeamParticipant(channel, viewerTeamIds)) return true;
  return isSharedToHuman;
}
