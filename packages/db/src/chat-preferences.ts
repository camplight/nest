import type Database from 'better-sqlite3';
import type { ChatPreference } from '../../schemas/src/chats';

type Row = {channelId:string; starred:number|null; starredAt:number|null; lastVisitedAt:number|null; lastOwnMessageAt:number|null};

function toPreference(row: Row): ChatPreference {
  return {channelId: row.channelId, starred: !!row.starred, starredAt: row.starredAt ?? null, lastVisitedAt: row.lastVisitedAt ?? 0, lastOwnMessageAt: row.lastOwnMessageAt ?? 0};
}

export function createChatPreferenceStore(db: Database.Database) {
  /** One entry per asked-for channel that has a preference row or an own delivered message. */
  function list(humanId: string, channelIds: string[]): ChatPreference[] {
    const found: ChatPreference[] = [];
    for (let i = 0; i < channelIds.length; i += 200) {
      const chunk = channelIds.slice(i, i + 200);
      const marks = chunk.map(() => '?').join(',');
      const rows = db.prepare(`
        SELECT c.channel_id AS channelId, pref.starred AS starred, pref.starred_at AS starredAt, pref.last_visited_at AS lastVisitedAt,
          (SELECT MAX(delivered_at) FROM product_message_requests m WHERE m.channel_id=c.channel_id AND m.sender_id=?) AS lastOwnMessageAt
        FROM (SELECT channel_id FROM product_chat_preferences WHERE human_id=? AND channel_id IN (${marks})
              UNION SELECT channel_id FROM product_message_requests WHERE sender_id=? AND delivered_at IS NOT NULL AND channel_id IN (${marks})) c
        LEFT JOIN product_chat_preferences pref ON pref.human_id=? AND pref.channel_id=c.channel_id`)
        .all(humanId, humanId, ...chunk, humanId, ...chunk, humanId) as Row[];
      for (const row of rows) found.push(toPreference(row));
    }
    return found;
  }
  function get(humanId: string, channelId: string): ChatPreference {
    return list(humanId, [channelId])[0] ?? {channelId, starred: false, starredAt: null, lastVisitedAt: 0, lastOwnMessageAt: 0};
  }
  function setStarred(humanId: string, channelId: string, starred: boolean, now = Date.now()): ChatPreference {
    db.prepare(`INSERT INTO product_chat_preferences(human_id,channel_id,starred,starred_at) VALUES (?,?,?,?)
      ON CONFLICT(human_id,channel_id) DO UPDATE SET starred=excluded.starred,
        starred_at=CASE WHEN excluded.starred=0 THEN NULL WHEN product_chat_preferences.starred=1 THEN product_chat_preferences.starred_at ELSE excluded.starred_at END`)
      .run(humanId, channelId, Number(starred), starred ? now : null);
    return get(humanId, channelId);
  }
  function recordVisit(humanId: string, channelId: string, at = Date.now()): void {
    db.prepare(`INSERT INTO product_chat_preferences(human_id,channel_id,last_visited_at) VALUES (?,?,?)
      ON CONFLICT(human_id,channel_id) DO UPDATE SET last_visited_at=MAX(last_visited_at,excluded.last_visited_at)`).run(humanId, channelId, at);
  }
  return {list, setStarred, recordVisit};
}
export type ChatPreferenceStore = ReturnType<typeof createChatPreferenceStore>;
