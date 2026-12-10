// The Canvases page: every canvas the person can open, by section (Recent, Yours, Shared with you, Workspace), as
// mini-map tiles or a list, with search, sort and a per-tile menu.
import {Clock, House, LayoutGrid, List, Lock, MoreHorizontal, Plus, Search, User, Users} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import type {CanvasLayout, CanvasOverview} from '@nest/schemas';
import {WorkspaceTopbar} from '../components/WorkspaceTopbar';
import {createCanvas, deleteCanvas, getOverview, isCanvasGone, renameCanvas, withFreshVersion} from './api';
import {RequestsAside} from './AccessNeeds';
import {useAccessRequests} from './access';
import {ConfirmDialog, NameDialog} from './CanvasSwitcher';
import {ShareDialog, type SharePerson} from './ShareDialog';
import './canvas.css';
import {LAYOUT_KEY, SECTIONS, ago, badgeFor, emptyText, inSection, sortCanvases, thumbBox, type Layout, type Section, type SortBy} from './canvases-page';

const SECTION_ICON: Record<Section, ReactNode> = {
  recent: <Clock size={18} aria-hidden="true"/>, yours: <User size={18} aria-hidden="true"/>,
  shared: <Users size={18} aria-hidden="true"/>, workspace: <House size={18} aria-hidden="true"/>,
};
const LOAD_FAILED = 'Could not load your canvases. Try again.';

export type TileAction = {label: string; run(): void; danger?: boolean; divider?: boolean};
type Names = ReadonlyMap<string, string>;
const ownerName = (ownerId: string, names: Names, viewerId: string) => ownerId === viewerId ? 'You' : names.get(ownerId) ?? 'Someone';
export const canvasLink = (id: string) => {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('view', 'canvas');
  url.searchParams.set('canvas', id);
  return url.toString();
};

/** The canvas drawn from its layout boxes: areas in their tint, cards as plain boxes. */
export function Thumb({layout}: {layout: CanvasLayout}) {
  const box = thumbBox(layout);
  return <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="canvases-thumb-svg">
    {layout.areas.map((a, i) => <rect key={`a${i}`} className="canvases-thumb-area" data-tint={a.tint} x={a.x} y={a.y} width={a.w} height={a.h} rx={26}/>)}
    {layout.cards.map((c, i) => <g key={`c${i}`}>
      <rect className="canvases-thumb-card" x={c.x} y={c.y} width={c.w} height={c.h} rx={14}/>
      <rect className="canvases-thumb-line" x={c.x + 18} y={c.y + 20} width={Math.min(130, Math.max(0, c.w - 36))} height={12} rx={6}/>
    </g>)}
  </svg>;
}

function Badge({canvas}: {canvas: CanvasOverview}) {
  const label = badgeFor(canvas);
  const icon = canvas.visibility === 'private' ? <Lock size={12} aria-hidden="true"/> : canvas.visibility === 'workspace' ? <House size={12} aria-hidden="true"/> : <Users size={12} aria-hidden="true"/>;
  return <span className={`canvases-badge${canvas.visibility === 'workspace' ? ' is-workspace' : ''}`}>{icon}{label}</span>;
}
function Face({name}: {name: string}) {
  return <span className="canvases-face" title={name} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
}

type TileProps = {
  canvas: CanvasOverview; names: Names; viewerId: string; section: Section; now: number;
  menu: boolean; actions: readonly TileAction[]; onOpen(): void; onMenu(open: boolean): void;
};
export function CanvasTile({canvas, names, viewerId, section, now, menu, actions, onOpen, onMenu}: TileProps) {
  const owner = ownerName(canvas.ownerId, names, viewerId);
  const here = canvas.here.humanIds.map(id => names.get(id) ?? 'Someone');
  return <article className="canvases-tile" aria-label={canvas.name}>
    <button type="button" className="canvases-tile-open" onClick={onOpen} aria-label={`Open ${canvas.name}`}/>
    <div className="canvases-tile-thumb">
      <Thumb layout={canvas.layout}/>
      {canvas.here.count ? <span className="canvases-live" title={here.join(', ')}>
        <span className="canvases-faces">{here.map((name, i) => <Face key={i} name={name}/>)}</span><span>{`${canvas.here.count} here now`}</span>
      </span> : null}
      <button type="button" className={`canvases-more${menu ? ' is-open' : ''}`} aria-label={`More for ${canvas.name}`} aria-haspopup="menu" aria-expanded={menu}
        onClick={() => onMenu(!menu)}><MoreHorizontal size={16} aria-hidden="true"/></button>
      {menu ? <div className="canvases-menu" role="menu" aria-label={canvas.name}>
        {actions.map(action => <div key={action.label} role="none">
          {action.divider ? <hr/> : null}
          <button type="button" role="menuitem" className={action.danger ? 'is-danger' : undefined} onClick={() => { onMenu(false); action.run(); }}>{action.label}</button>
        </div>)}
      </div> : null}
    </div>
    <div className="canvases-tile-meta">
      <div className="canvases-tile-line"><span className="canvases-tile-name">{canvas.name}</span><Badge canvas={canvas}/></div>
      <div className="canvases-tile-sub"><Face name={owner}/>{owner} · {section === 'recent' ? `opened ${ago(canvas.openedAt, now)}` : `edited ${ago(canvas.updatedAt, now)}`}</div>
    </div>
  </article>;
}

export function CanvasRow({canvas, names, viewerId, now, onOpen}: {canvas: CanvasOverview; names: Names; viewerId: string; now: number; onOpen(): void}) {
  const owner = ownerName(canvas.ownerId, names, viewerId);
  return <li className="canvases-row">
    <button type="button" onClick={onOpen} aria-label={`Open ${canvas.name}`}>
      <span className="canvases-row-mini"><Thumb layout={canvas.layout}/></span>
      <b className="canvases-row-name">{canvas.name}</b>
      <span className="canvases-row-owner"><Face name={owner}/>{owner}</span>
      <span className="canvases-row-access"><Badge canvas={canvas}/></span>
      <span className="canvases-row-opened">{canvas.openedAt === null ? 'Never opened' : ago(canvas.openedAt, now)}</span>
    </button>
  </li>;
}

function readLayout(): Layout {
  try { return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

type PageProps = {
  viewerId: string;
  humans: SharePerson[];
  onOpen(canvasId: string): void;
  onMenu(): void;
  /** Review in the sidebar's requests note: opens that canvas with its Needs you open. */
  onReview?(canvasId: string): void;
};
type Dialog = {kind: 'create'} | {kind: 'rename' | 'delete' | 'share'; canvas: CanvasOverview} | null;

export function CanvasesPage({viewerId, humans, onOpen, onMenu, onReview}: PageProps) {
  const {requests} = useAccessRequests(Boolean(viewerId));
  const [canvases, setCanvases] = useState<CanvasOverview[] | null>(null);
  const [error, setError] = useState('');
  const [section, setSection] = useState<Section>('recent');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortBy>('opened');
  const [layout, setLayout] = useState<Layout>(readLayout);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const load = useCallback(async () => {
    try {
      const next = await getOverview();
      if (!mounted.current) return next;
      setCanvases(next); setError(''); setNow(Date.now());
      return next;
    } catch {
      if (mounted.current) setError(LOAD_FAILED);
      return null;
    }
  }, []);
  useEffect(() => {
    void load();
    // Faces and "opened … ago" stay current while the page is open.
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);
  // The first visit lands on Recent; with nothing opened yet, on Yours.
  const landed = useRef(false);
  useEffect(() => {
    if (!canvases || landed.current) return;
    landed.current = true;
    if (!canvases.some(c => inSection(c, 'recent'))) setSection('yours');
  }, [canvases]);
  useEffect(() => {
    if (!menuFor) return;
    const close = (event: PointerEvent) => { if (!(event.target as Element).closest?.('.canvases-menu, .canvases-more')) setMenuFor(null); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuFor(null); };
    document.addEventListener('pointerdown', close);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); window.removeEventListener('keydown', key); };
  }, [menuFor]);

  const names = useMemo(() => new Map(humans.flatMap(h => h.id ? [[h.id, h.username] as const] : [])), [humans]);
  const list = canvases ?? [];
  const needle = query.trim().toLowerCase();
  const shown = sortCanvases(list.filter(c => inSection(c, section) && c.name.toLowerCase().includes(needle)), sort);
  const title = SECTIONS.find(s => s.id === section)!.title;

  const chooseLayout = (next: Layout) => {
    setLayout(next);
    try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* storage may be unavailable */ }
  };
  const freshVersion = (id: string) => async () => (await load())?.find(c => c.id === id)?.version ?? null;
  const copy = (id: string) => {
    void navigator.clipboard?.writeText(canvasLink(id)).then(() => setNotice('Link copied.'), () => setNotice('Could not copy the link.'));
  };
  const actions = (canvas: CanvasOverview): TileAction[] => [
    {label: 'Open', run: () => onOpen(canvas.id)},
    {label: 'Open in new tab', run: () => { window.open(canvasLink(canvas.id), '_blank', 'noopener'); }},
    {label: 'Copy link', run: () => copy(canvas.id)},
    ...(canvas.role === 'owner' ? [
      {label: 'Rename', divider: true, run: () => setDialog({kind: 'rename', canvas})},
      {label: 'Share…', run: () => setDialog({kind: 'share', canvas})},
      {label: 'Delete', divider: true, danger: true, run: () => setDialog({kind: 'delete', canvas})},
    ] : []),
  ];
  const close = () => setDialog(null);

  return <section className="dashboard canvases-page" aria-label="Canvases">
    <WorkspaceTopbar onMenu={onMenu}/>
    <div className="canvases-head">
      <h1>Canvases</h1>
      <button type="button" className="canvases-new" onClick={() => setDialog({kind: 'create'})}><Plus size={16} aria-hidden="true"/>New canvas</button>
    </div>
    <div className="canvases-body">
      <nav className="canvases-side" aria-label="Sections">
        {SECTIONS.map(s => <button key={s.id} type="button" aria-current={section === s.id ? 'page' : undefined} onClick={() => setSection(s.id)}>
          {SECTION_ICON[s.id]}<span>{s.title}</span><span className="canvases-count">{list.filter(c => inSection(c, s.id)).length}</span>
        </button>)}
        <RequestsAside incoming={requests.incoming} names={names} onReview={request => (onReview ?? onOpen)(request.canvasId)}/>
      </nav>
      <div className="canvases-content">
        <div className="canvases-bar">
          <h2>{title}</h2>
          <label className="canvases-search"><Search size={16} aria-hidden="true"/><input value={query} placeholder="Search canvases" aria-label="Search canvases" onChange={event => setQuery(event.target.value)}/></label>
          <select className="canvases-sort" aria-label="Sort" value={sort} onChange={event => setSort(event.target.value as SortBy)}>
            <option value="opened">Last opened</option><option value="edited">Last edited</option><option value="name">Name</option>
          </select>
          <div className="canvases-seg" role="group" aria-label="Layout">
            <button type="button" aria-label="Tiles" aria-pressed={layout === 'grid'} onClick={() => chooseLayout('grid')}><LayoutGrid size={16} aria-hidden="true"/></button>
            <button type="button" aria-label="List" aria-pressed={layout === 'list'} onClick={() => chooseLayout('list')}><List size={16} aria-hidden="true"/></button>
          </div>
        </div>
        {notice ? <p className="canvases-notice" role="status">{notice}</p> : null}
        {error ? <p className="canvases-error" role="alert">{error} <button type="button" onClick={() => void load()}>Retry</button></p> : null}
        {!canvases ? (error ? null : <p className="canvases-empty" role="status">Loading canvases…</p>)
          : !shown.length ? <p className="canvases-empty">{emptyText(section, Boolean(needle))}</p>
            : layout === 'list' ? <div className="canvases-list">
              <div className="canvases-list-head" aria-hidden="true"><span/><span>Name</span><span>Owner</span><span>Access</span><span>Opened</span></div>
              <ul aria-label={title}>{shown.map(c => <CanvasRow key={c.id} canvas={c} names={names} viewerId={viewerId} now={now} onOpen={() => onOpen(c.id)}/>)}</ul>
            </div>
              : <div className="canvases-grid">{shown.map(c => <CanvasTile key={c.id} canvas={c} names={names} viewerId={viewerId} section={section} now={now}
                menu={menuFor === c.id} actions={actions(c)} onOpen={() => onOpen(c.id)} onMenu={open => setMenuFor(open ? c.id : null)}/>)}</div>}
      </div>
    </div>
    {dialog?.kind === 'create' ? <NameDialog title="New canvas" submit="Create canvas" initial="" placeholder="Launch" onClose={close}
      onSubmit={async name => { const created = await createCanvas(name); onOpen(created.id); }}/> : null}
    {dialog?.kind === 'rename' ? <NameDialog title="Rename canvas" submit="Rename" initial={dialog.canvas.name} onClose={close}
      onSubmit={async name => { await withFreshVersion(dialog.canvas.version, freshVersion(dialog.canvas.id), version => renameCanvas(dialog.canvas.id, name, version)); await load(); }}/> : null}
    {dialog?.kind === 'delete' ? <ConfirmDialog title="Delete canvas" submit="Delete canvas" onClose={close} onSubmit={async () => {
      try { await withFreshVersion(dialog.canvas.version, freshVersion(dialog.canvas.id), version => deleteCanvas(dialog.canvas.id, version)); } catch (reason) { if (!isCanvasGone(reason)) throw reason; }
      await load();
    }}>Delete canvas "{dialog.canvas.name}"? The chats on it are not deleted.</ConfirmDialog> : null}
    {dialog?.kind === 'share' ? <ShareDialog canvasId={dialog.canvas.id} ownerId={dialog.canvas.ownerId} humans={humans}
      version={() => canvases?.find(c => c.id === dialog.canvas.id)?.version ?? dialog.canvas.version} freshVersion={freshVersion(dialog.canvas.id)}
      onSaved={() => void load()} onClose={close}/> : null}
  </section>;
}
