import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { AccessDecision, CanvasAccessRequest, CanvasAccessRequests, CanvasLocation, WorkspaceRole } from '../../schemas/src/canvas';
import type { CanvasStore } from './canvases';

/** A request that does not exist, is already decided, or whose canvas is gone: callers answer 404. */
export class CanvasAccessNotFoundError extends Error {
  constructor() { super('Not found'); this.name = 'CanvasAccessNotFoundError'; }
}

export type NewAccessRequest = { canvasId: string; humanId: string; requestedBy: string; role: WorkspaceRole; note: string; channelId: string };

export function createCanvasAccessStore(db: Database.Database, canvases: CanvasStore) {
  const select = `SELECT r.id, r.canvas_id AS canvasId, c.name AS canvasName, r.human_id AS humanId, r.requested_by AS requestedBy, r.role, r.note,
      r.channel_id AS channelId, r.status, r.created_at AS createdAt, r.decided_at AS decidedAt, r.decided_by AS decidedBy, r.seen_at AS seenAt
    FROM product_canvas_access_requests r JOIN product_canvases c ON c.id=r.canvas_id`;
  const byId = (id: string) => db.prepare(`${select} WHERE r.id=?`).get(id) as CanvasAccessRequest | undefined;
  function audit(type: string, actor: string, payload: unknown) {
    db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES (?,?,?,?)').run(type, actor, JSON.stringify(payload), Date.now());
  }

  /** The canvases holding a chat, oldest placement first. Closed ones are listed only for a member of the chat. */
  function locate(channelId: string, humanId: string, member: boolean): CanvasLocation {
    const rows = db.prepare(`SELECT c.id, c.name, c.owner_id AS ownerId FROM product_canvas_cards k JOIN product_canvases c ON c.id=k.canvas_id
      WHERE k.channel_id=? ORDER BY k.placed_at, c.id`).all(channelId) as { id: string; name: string; ownerId: string }[];
    const location: CanvasLocation = { open: [], closed: [] };
    for (const row of rows) {
      const canvas = canvases.get(row.id, humanId);
      if (canvas) location.open.push({ id: canvas.id, name: canvas.name, role: canvas.role, openedAt: canvas.openedAt });
      else if (member) location.closed.push(row);
    }
    return location;
  }
  /** Chats on canvases: every card's chat on a canvas the person can open, and on the others only when `member(chat)`. */
  function placed(humanId: string, member: (channelId: string) => boolean): string[] {
    const rows = db.prepare('SELECT DISTINCT canvas_id AS canvasId, channel_id AS channelId FROM product_canvas_cards').all() as { canvasId: string; channelId: string }[];
    const openable = new Map<string, boolean>();
    const can = (id: string) => { if (!openable.has(id)) openable.set(id, canvases.get(id, humanId) !== null); return openable.get(id)!; };
    return [...new Set(rows.filter(row => can(row.canvasId) || member(row.channelId)).map(row => row.channelId))].sort();
  }
  /** Records that a canvas handled a person for a chat: Nest added them (`added`), or they were already in. */
  function grant(canvasId: string, channelId: string, humanId: string, added: boolean) {
    db.prepare('INSERT OR IGNORE INTO product_canvas_chat_grants(canvas_id,channel_id,human_id,added,created_at) VALUES (?,?,?,?,?)').run(canvasId, channelId, humanId, added ? 1 : 0, Date.now());
  }
  /** Every person and chat the canvas handled; `added` ones are the chats it added them to. */
  function grants(canvasId: string): { channelId: string; humanId: string; added: boolean }[] {
    return (db.prepare('SELECT channel_id AS channelId, human_id AS humanId, added FROM product_canvas_chat_grants WHERE canvas_id=? ORDER BY human_id, channel_id').all(canvasId) as { channelId: string; humanId: string; added: number }[])
      .map(row => ({ ...row, added: row.added === 1 }));
  }
  function dropGrants(canvasId: string, humanIds: readonly string[]) {
    const drop = db.prepare('DELETE FROM product_canvas_chat_grants WHERE canvas_id=? AND human_id=?');
    db.transaction(() => { for (const humanId of humanIds) drop.run(canvasId, humanId); })();
  }
  /** One pending request per person and canvas: asking again updates it. */
  function request(input: NewAccessRequest) {
    return db.transaction(() => {
      const now = Date.now();
      const pending = db.prepare("SELECT id FROM product_canvas_access_requests WHERE canvas_id=? AND human_id=? AND status='pending'").get(input.canvasId, input.humanId) as { id: string } | undefined;
      const id = pending?.id ?? randomUUID();
      if (pending) db.prepare('UPDATE product_canvas_access_requests SET requested_by=?, role=?, note=?, channel_id=?, created_at=? WHERE id=?')
        .run(input.requestedBy, input.role, input.note, input.channelId, now, id);
      else db.prepare("INSERT INTO product_canvas_access_requests(id,canvas_id,human_id,requested_by,role,note,channel_id,status,created_at) VALUES (?,?,?,?,?,?,?,'pending',?)")
        .run(id, input.canvasId, input.humanId, input.requestedBy, input.role, input.note, input.channelId, now);
      audit('audit.canvas.access.requested', input.requestedBy, { canvasId: input.canvasId, requestId: id, humanId: input.humanId, role: input.role });
      return byId(id)!;
    })();
  }
  function get(id: string) { return byId(id) ?? null; }
  function list(humanId: string): CanvasAccessRequests {
    return {
      incoming: db.prepare(`${select} WHERE c.owner_id=? AND r.status='pending' ORDER BY r.created_at DESC, r.id`).all(humanId) as CanvasAccessRequest[],
      mine: db.prepare(`${select} WHERE r.human_id=? AND (r.status='pending' OR r.seen_at IS NULL) ORDER BY r.created_at DESC, r.id`).all(humanId) as CanvasAccessRequest[],
    };
  }
  /**
   * The owner's answer. A yes adds the person as a member at the role chosen (never lowering a higher one) and turns a
   * private canvas shared; it bumps the canvas version so open boards refresh.
   */
  function decide(id: string, decision: AccessDecision, actor: string) {
    return db.transaction(() => {
      const found = byId(id);
      if (!found || found.status !== 'pending') throw new CanvasAccessNotFoundError();
      canvases.access(found.canvasId, actor, 'owner');
      const now = Date.now();
      if (decision !== 'decline') {
        db.prepare(`INSERT INTO product_canvas_members(canvas_id,human_id,role) VALUES (?,?,?)
          ON CONFLICT(canvas_id,human_id) DO UPDATE SET role=CASE WHEN product_canvas_members.role='edit' THEN 'edit' ELSE excluded.role END`).run(found.canvasId, found.humanId, decision);
        db.prepare("UPDATE product_canvases SET visibility=CASE WHEN visibility='private' THEN 'shared' ELSE visibility END, version=version+1, updated_at=? WHERE id=?").run(now, found.canvasId);
      }
      // A yes keeps the role granted (the owner may let them view when they asked to edit), so the requester is told it.
      db.prepare('UPDATE product_canvas_access_requests SET status=?, role=?, decided_at=?, decided_by=? WHERE id=?')
        .run(decision === 'decline' ? 'declined' : 'approved', decision === 'decline' ? found.role : decision, now, actor, id);
      audit('audit.canvas.access.decided', actor, { canvasId: found.canvasId, requestId: id, decision });
      return byId(id)!;
    })();
  }
  /** The requester saw the outcome: it leaves their list. */
  function seen(id: string, humanId: string) {
    db.prepare("UPDATE product_canvas_access_requests SET seen_at=? WHERE id=? AND human_id=? AND status<>'pending'").run(Date.now(), id, humanId);
  }
  return { locate, placed, grant, grants, dropGrants, request, get, list, decide, seen };
}
export type CanvasAccessStore = ReturnType<typeof createCanvasAccessStore>;
