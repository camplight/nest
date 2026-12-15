export type ChannelParticipant = {
  subscriberType: string;
  subscriberId: string;
};

export type ChannelShare = {
  viewerType: string;
  viewerId: string;
};

export type Channel = {
  id: string;
  name: string;
  description?: string | null;
  kind?: string;
  visibility?: "PUBLIC" | "PRIVATE";
  ownerHumanId?: string | null;
  archivedAt?: number | null;
  /** The engine's row field (GET /api/channels spreads the row, so it is snake_case); camelCase in fixtures. */
  created_at?: number | null;
  createdAt?: number | null;
  participants?: ChannelParticipant[];
  shares?: ChannelShare[];
  canPost?: boolean;
  canManage?: boolean;
  /** The engine's free-form channel metadata (Nest markers such as `nestFirstLook`). */
  metadata?: Record<string, unknown> | null;
};

export type Agent = {
  mode?: "CLASSIC" | "WRAPPED";
  modelId?: string;
  modelCapabilities?: { realtimeAudioInput?: boolean; realtimeAudioOutput?: boolean };
  icon?: string | null;
  id?: string;
  name: string;
  description?: string | null;
  visibility?: "PUBLIC" | "PRIVATE";
  ownerHumanId?: string | null;
  runtimeState?: string;
  lastStartedAt?: number | null;
  desiredState?: string;
  updatedAt?: number;
};

export type EventRow = {
  id: string;
  type: string;
  source: string;
  createdAt?: number;
  deliverAt?: number;
  channelId?: string;
  payload?: unknown;
  payloadTruncated?: boolean;
  status?: string;
  parentEventId?: string;
};

export type AuthMe = {
  id?: string | null;
  username?: string | null;
  mustChangePassword?: boolean;
};

export type Team = {
  id: string;
  name: string;
};
