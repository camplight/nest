// Sharing roles for the Share dialog. Pure.
import type {CanvasVisibility,WorkspaceRole} from '@nest/schemas';

export type ShareRole = 'edit' | 'view';
/** What a chosen person can do: the higher of their own role and everyone's (on a workspace canvas). */
export function effectiveRole(stored: ShareRole, workspace: WorkspaceRole | null): ShareRole {
  return stored === 'edit' || workspace === 'edit' ? 'edit' : 'view';
}
/** The chosen people who edit only because everyone could, so leaving `from` takes edit away from them. */
export function losingEdit(stored: ReadonlyMap<string, ShareRole>, from: WorkspaceRole | null): string[] {
  return from === 'edit' ? [...stored].filter(([, role]) => role === 'view').map(([id]) => id) : [];
}
/** People the canvas added to its chats who could not open it after saving `visibility` with `members`. */
export function losingChats(joined: readonly string[], ownerId: string, visibility: CanvasVisibility, members: readonly string[]): string[] {
  if (visibility === 'workspace') return [];
  return joined.filter(id => id !== ownerId && (visibility === 'private' || !members.includes(id)));
}
