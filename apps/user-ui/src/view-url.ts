import {isOnboardingEntry} from './workspace-entry';

export type View = 'dashboard' | 'workspace' | 'agents' | 'chats' | 'projects' | 'community' | 'canvas' | 'canvases';

const PLAIN: ReadonlySet<string> = new Set(['agents', 'chats', 'community', 'canvas', 'canvases', 'dashboard']);

/**
 * The page a URL opens. `?view=projects` without a project (and not the New project form) is the old list page: it
 * opens Chats, and `rewrite` is the same URL saying `view=chats`, for the caller to apply with `history.replaceState`.
 */
export function readView(url: URL): {view: View; rewrite: URL | null} {
  if (url.searchParams.get('channel')) return {view: 'workspace', rewrite: null};
  if (isOnboardingEntry(url)) return {view: 'agents', rewrite: null};
  const view = url.searchParams.get('view') ?? '';
  if (view === 'projects') {
    const form = url.searchParams.get('tab') === 'new' || url.searchParams.get('create') === 'project';
    if (url.searchParams.get('project') || form) return {view: 'projects', rewrite: null};
    const rewrite = new URL(url);
    rewrite.searchParams.set('view', 'chats');
    return {view: 'chats', rewrite};
  }
  return {view: PLAIN.has(view) ? view as View : 'dashboard', rewrite: null};
}
