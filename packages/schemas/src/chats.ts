import { z } from 'zod';

export type ChatPreference = {channelId:string; starred:boolean; starredAt:number|null; lastVisitedAt:number; lastOwnMessageAt:number};
export const StarChatSchema = z.object({starred: z.boolean()}).strict();
