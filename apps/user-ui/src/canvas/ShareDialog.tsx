// Owner-only sharing: Private, chosen people or everyone in the workspace (Can view / Can edit), chosen people each with
// their own role on top. Save calls putMembers. The people list is read fresh when the dialog opens. Everyone who can
// open the canvas joins its chats, so a save that takes the canvas from people the canvas added to chats first asks
// whether they leave those chats too (user decision, 2026-12-10).
import {useEffect,useId,useMemo,useState} from 'react';
import {MAX_MEMBERS,type CanvasVisibility,type WorkspaceRole} from '@nest/schemas';
import {getMembers,listAccessRequests,listHumans,putMembers,withFreshVersion} from './api';
import {effectiveRole,losingChats,losingEdit} from './share';
import {Modal} from './CanvasSwitcher';

export type SharePerson = {id?: string; username: string};
type Role = 'edit' | 'view';
type Person = {id: string; username: string};
const SEARCH_ABOVE = 8;

type ShareProps = {
  canvasId: string;
  ownerId: string;
  /** App's people; the owner is left out. */
  humans: SharePerson[];
  /** The canvas version now, and re-read after a conflict (null when the canvas is gone). */
  version(): number;
  freshVersion(): Promise<number | null>;
  onSaved(): void;
  onClose(): void;
};

export function ShareDialog({canvasId, ownerId, humans, version, freshVersion, onSaved, onClose}: ShareProps) {
  const [visibility, setVisibility] = useState<CanvasVisibility | null>(null);
  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceRole | null>(null);
  /** Everyone's role when the dialog opened: leaving workspace edit takes edit away from chosen viewers. */
  const [savedWorkspace, setSavedWorkspace] = useState<WorkspaceRole | null>(null);
  const [roles, setRoles] = useState<Map<string, Role>>(new Map());
  const [known, setKnown] = useState<Person[]>([]);
  const [joined, setJoined] = useState<string[]>([]);
  /** People a save would take the canvas from while the canvas put them in chats: the question is showing. */
  const [asking, setAsking] = useState<string[] | null>(null);
  const [fresh, setFresh] = useState<Person[]>([]);
  const [asked, setAsked] = useState<Map<string, Role>>(new Map());
  const [query, setQuery] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const group = useId();

  useEffect(() => {
    let current = true;
    getMembers(canvasId).then(result => {
      if (!current) return;
      setVisibility(result.visibility);
      setWorkspaceRole(result.workspaceRole ?? null);
      setSavedWorkspace(result.workspaceRole ?? null);
      setRoles(new Map(result.members.flatMap(m => m.role === 'edit' || m.role === 'view' ? [[m.humanId, m.role] as const] : [])));
      setKnown(result.members.map(m => ({id: m.humanId, username: m.username})));
      setJoined(result.joined ?? []);
    }).catch(() => { if (current) setLoadFailed(true); });
    // People invited after App loaded, and who asked to open this canvas; either may fail without blocking sharing.
    listHumans().then(list => { if (current) setFresh(list); }).catch(() => {});
    listAccessRequests().then(requests => {
      if (current) setAsked(new Map(requests.incoming.filter(r => r.canvasId === canvasId).map(r => [r.humanId, r.role])));
    }).catch(() => {});
    return () => { current = false; };
  }, [canvasId]);

  // Everyone App knows, the fresh list, plus anyone already a member who neither lists.
  const people = useMemo(() => {
    const byId = new Map<string, string>();
    for (const person of [...humans, ...fresh, ...known]) if (person.id && person.id !== ownerId && !byId.has(person.id)) byId.set(person.id, person.username);
    return [...byId].map(([id, username]) => ({id, username})).sort((a, b) => a.username.localeCompare(b.username));
  }, [humans, fresh, known, ownerId]);
  const losing = visibility === 'workspace' ? [] : losingEdit(roles, savedWorkspace).flatMap(id => people.find(p => p.id === id)?.username ?? []);

  const setRole = (id: string, role: Role | null) => setRoles(current => {
    const next = new Map(current);
    if (role) next.set(id, role); else next.delete(id);
    return next;
  });
  const choose = (next: CanvasVisibility) => {
    setVisibility(next);
    if (next === 'workspace' && !workspaceRole) setWorkspaceRole('view');
  };
  const chosenMembers = () => visibility === 'private' ? [] : [...roles].filter(([id]) => people.some(p => p.id === id)).map(([humanId, role]) => ({humanId, role}));
  function requestSave() {
    if (!visibility || busy) return;
    const leaving = losingChats(joined, ownerId, visibility, chosenMembers().map(m => m.humanId));
    if (leaving.length) setAsking(leaving); else void save(false);
  }
  async function save(removeFromChats: boolean) {
    if (!visibility || busy) return;
    setBusy(true); setError('');
    const members = chosenMembers();
    try {
      await withFreshVersion(version(), freshVersion, v => putMembers(canvasId,
        {visibility, ...(visibility === 'workspace' ? {workspaceRole: workspaceRole ?? 'view'} : {}), members, version: v, ...(removeFromChats ? {removeFromChats} : {})}));
      onSaved();
      onClose();
    } catch {
      setError('Could not save sharing. Try again.');
      setBusy(false);
    }
  }

  return <Modal label="Share canvas" onClose={onClose}>
    <h2>Share canvas</h2>
    {loadFailed ? <p className="canvas-error" role="alert">Could not load sharing. Close this and try again.</p> : !visibility ? <p>Loading…</p> : asking ? <>
      <ChatRemovalQuestion names={asking.map(id => people.find(p => p.id === id)?.username ?? 'a former member')} busy={busy} onAnswer={remove => void save(remove)}/>
      {error ? <p className="canvas-error" role="alert">{error}</p> : null}
    </> : <>
      <ShareForm group={group} visibility={visibility} workspaceRole={visibility === 'workspace' ? workspaceRole ?? 'view' : null} roles={roles} people={people}
        asked={asked} query={query} losing={losing} onVisibility={choose} onWorkspaceRole={setWorkspaceRole} onRole={setRole} onQuery={setQuery}/>
      {error ? <p className="canvas-error" role="alert">{error}</p> : null}
      <div className="canvas-modal-actions">
        <button type="button" data-close className="canvas-modal-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="canvas-button" disabled={busy} onClick={requestSave}>Save</button>
      </div>
    </>}
  </Modal>;
}

type ShareFormProps = {
  group: string; visibility: CanvasVisibility; workspaceRole: WorkspaceRole | null;
  roles: ReadonlyMap<string, Role>; people: Person[];
  /** Pending requests to open this canvas, by person. */
  asked: ReadonlyMap<string, Role>;
  query: string;
  /** Usernames who edit only because everyone can, and would not after this change. */
  losing: string[];
  onVisibility(visibility: CanvasVisibility): void; onWorkspaceRole(role: WorkspaceRole): void; onRole(id: string, role: Role | null): void; onQuery(query: string): void;
};

/** The dialog's choices, without state: who can open the canvas and with which role. */
export function ShareForm({group, visibility, workspaceRole, roles, people, asked, query, losing, onVisibility, onWorkspaceRole, onRole, onQuery}: ShareFormProps) {
  const shown = people.filter(person => person.username.toLowerCase().includes(query.trim().toLowerCase()));
  // The server takes at most 30 members: at the cap, only chosen people can still be changed.
  const chosen = [...roles.keys()].filter(id => people.some(p => p.id === id)).length;
  const full = chosen >= MAX_MEMBERS;
  const capId = useId();
  const everyone = visibility === 'workspace' ? workspaceRole ?? 'view' : null;
  return <>
    <div role="radiogroup" aria-label="Visibility" className="canvas-share-visibility">
      <label><input type="radio" name={group} checked={visibility === 'private'} onChange={() => onVisibility('private')}/>Private</label>
      <label><input type="radio" name={group} checked={visibility === 'shared'} onChange={() => onVisibility('shared')}/>Shared with chosen people</label>
      <span className="canvas-share-everyone">
        <label><input type="radio" name={group} checked={visibility === 'workspace'} onChange={() => onVisibility('workspace')}/>Everyone in the workspace</label>
        {everyone ? <select aria-label="Everyone's access" value={everyone} onChange={event => onWorkspaceRole(event.target.value as WorkspaceRole)}>
          <option value="view">Can view</option>
          <option value="edit">Can edit</option>
        </select> : null}
      </span>
    </div>
    {visibility !== 'private' ? <div className="canvas-share-people">
      {everyone ? <p className="canvas-share-note">Everyone {everyone === 'edit' ? 'can edit' : 'can view'}. The people below get their own role on top.</p> : null}
      {people.length > SEARCH_ABOVE ? <input type="search" aria-label="Search people" placeholder="Search people" value={query} onChange={event => onQuery(event.target.value)}/> : null}
      {full ? <p id={capId} className="canvas-share-cap">Up to {MAX_MEMBERS} people.</p> : null}
      {shown.length ? <ul aria-label="People">
        {shown.map(person => {
          const role = roles.get(person.id);
          const raised = role && everyone && effectiveRole(role, everyone) !== role;
          const request = asked.get(person.id);
          return <li key={person.id}>
            <label><input type="checkbox" checked={Boolean(role)} disabled={full && !role} aria-describedby={full && !role ? capId : undefined}
              onChange={event => onRole(person.id, event.target.checked ? 'view' : null)}/>{person.username}
              {request ? <span className="canvas-share-asked"> asked to {request}</span> : null}</label>
            {raised ? <span className="canvas-share-raised">Can edit (everyone can)</span>
              : <select aria-label={`Access for ${person.username}`} value={role ?? 'view'} disabled={!role} onChange={event => onRole(person.id, event.target.value as Role)}>
                <option value="edit">Can edit</option>
                <option value="view">Can view</option>
              </select>}
          </li>;
        })}
      </ul> : <p className="canvas-menu-empty">{people.length ? 'No one matches.' : 'There is no one else to share with yet.'}</p>}
      {losing.length ? <p className="canvas-share-note" role="status">{losing.join(', ')} would go back to view.</p> : null}
    </div> : null}
    <p className="canvas-share-note">Everyone who can open this canvas joins every chat on it.</p>
  </>;
}

const listNames = (names: readonly string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** Asked on Save when people lose the canvas: do they leave the chats the canvas added them to? */
export function ChatRemovalQuestion({names, busy, onAnswer}: {names: readonly string[]; busy: boolean; onAnswer(remove: boolean): void}) {
  return <>
    <p role="status">Also remove {listNames(names)} from the chats they joined through this canvas?</p>
    <p className="canvas-share-note">Chats they created or were already in stay theirs.</p>
    <div className="canvas-modal-actions">
      <button type="button" className="canvas-modal-cancel" disabled={busy} onClick={() => onAnswer(false)}>Keep them in the chats</button>
      <button type="button" className="canvas-button" disabled={busy} onClick={() => onAnswer(true)}>Remove from chats</button>
    </div>
  </>;
}
