import { scheduleError } from '../schedules';
import { useCallback, useEffect, useRef, useState } from 'react';
import { edit, hasConflict, isDirty, type DispatchOptions, type Change, type Draft, type Run, type State, type View } from './model';

export type Action = 'dispatch' | 'approve' | 'cancel' | 'resume';
export type Dispatch = (data: Record<string,unknown>) => void;

type Reply = State & {runId?: string};
type Pending = {requestId:string; role:string; queued:true};
type Receipt = {pending:true}|{runId:string};
class Rejected extends Error {}

async function request<T=Reply|Pending>(action:string, body?:unknown):Promise<T> {
  const response = await fetch('/api/factory/'+action, {
    method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(body ? 45000 : 10000),
    ...(body ? { headers:{'Content-Type':'application/json'}, body:JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Rejected(result.error || 'Unable to reach the local factory.');
  return result;
}

const message = (e: unknown) => e instanceof Error ? e.message : 'Unexpected response.';
export function useFactory(initialView:View = 'Canvas') {
  const [state,setState] = useState<State>();
  const [draft,setDraft] = useState<Draft>();
  const [validation,setValidation] = useState<{draft:Draft; error:string; dispatch?:DispatchOptions[]}>();
  const past = useRef<Draft[]>([]);
  const future = useRef<Draft[]>([]);
  const [view,setView] = useState<View>(initialView);
  const [selectedId,select] = useState<string>();
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const [offline,setOffline] = useState('');
  const [notice,setNotice] = useState('');
  const [queued,setQueued] = useState<Pending>();
  const reading = useRef(false);
  const writing = useRef(false);
  const generation = useRef(0);

  const changed = !!(state && draft && isDirty(draft,state));
  const conflict = !!(changed && state && draft && hasConflict(draft,state));
  const validationPending = changed && draft !== validation?.draft;
  const checked = changed && !validationPending && !conflict ? validation : undefined;
  const scheduleDispatch = changed ? checked?.dispatch : state?.dispatch;
  const validationError = checked?.error || (state && checked?.dispatch ?
    scheduleError(state,checked.draft.definition,checked.dispatch) : '');
  useEffect(()=>{
    if (!changed || !draft || conflict) return;
    let active = true;
    const timer = setTimeout(()=>{
      void request<{valid:true;dispatch:DispatchOptions[]}>('validate',{definition:draft.definition}).then(
        ({dispatch})=>{ if (active) setValidation({draft,error:'',dispatch:dispatch ?? []}); },
        e=>{ if (active) setValidation({draft,error:message(e)}); },
      );
    },240);
    return ()=>{ active=false;clearTimeout(timer); };
  },[draft,changed,conflict]);

  const openRun = (id: string) => { select(id); setView('Runs') };
  const refresh = useCallback(async () => {
    if (reading.current || writing.current) return;
    reading.current = true;
    const generationAtStart = generation.current;
    try {
      const result = await request('state');
      if (generation.current === generationAtStart && 'definition' in result) {
        setState(result); setOffline('');
      }
    } catch (e) {
      if (generation.current === generationAtStart) setOffline(message(e));
    } finally { reading.current = false; }
  },[]);

  const active = queued || state?.runs.some(run => run.status === 'running');
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, active ? 1400 : 5000);
    return () => clearInterval(timer);
  },[refresh,!!active]);

  useEffect(() => {
    if (!queued) return;
    let active = true;
    let timer:number;
    async function poll(command:Pending) {
      try {
        const receipt = await request<Receipt>('receipts/'+encodeURIComponent(command.requestId)+'/'+encodeURIComponent(command.role));
        if (!active) return;
        if ('runId' in receipt) {
          openRun(receipt.runId); setQueued(undefined); void refresh(); return;
        }
      } catch (e) {
        if (!active) return;
        // A worker rejection is final. A dropped connection says nothing about the command.
        if (e instanceof Rejected) { setError(e.message); setQueued(undefined); return; }
      }
      timer = window.setTimeout(()=>void poll(command),1600);
    }
    void poll(queued);
    return ()=>{ active=false; clearTimeout(timer); };
  },[queued,refresh]);
  useEffect(() => {
    if (!queued) return;
    const run = state?.runs.find(r => r.requestId === queued.requestId || r.requestIds?.includes(queued.requestId));
    if (run) { openRun(run.id); setQueued(undefined); }
  },[queued,state]);
  useEffect(() => {
    if (!changed) return;
    const prevent = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload',prevent);
  },[changed]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''),3500);
    return () => clearTimeout(timer);
  },[notice]);

  function update(change: Change) {
    if (!state || writing.current) return;
    const base = changed && draft ? draft : {definition:state.definition, revision:state.revision};
    const next = edit(base,change);
    if (!isDirty(next,base)) return;
    past.current = [...past.current.filter(d=>d.revision===base.revision).slice(-49),base];
    future.current = [];
    setValidation(undefined);
    setDraft(isDirty(next,state) ? next : undefined);
    setNotice('');
  }

  function travel(from:Draft[], to:Draft[]) {
    if (!state || writing.current || from.at(-1)?.revision !== state.revision) return;
    to.push(draft ?? {definition:state.definition,revision:state.revision});
    const next = from.pop()!;
    setValidation(undefined);
    setDraft(isDirty(next,state)?next:undefined);
  }

  function discard() {
    past.current = []; future.current = [];
    setValidation(undefined); setDraft(undefined); setError('');
  }

  async function send(action: Action | 'definition', data: Record<string,unknown>) {
    if (writing.current || !state || queued) return;
    writing.current = true;
    generation.current++;
    setBusy(action); setError(''); setNotice('');
    const requestId = crypto.randomUUID();
    try {
      const result = await request(action,action === 'definition' ? data : {requestId,...data});
      if ('queued' in result) { setQueued(result); setView('Runs'); return; }
      setState(result); setOffline('');
      if (action === 'definition') {
        discard();
        setNotice('Saved to .factory/workflows.json');
      } else {
        const runId = result.runId ?? result.runs.find(r => r.requestId === requestId)?.id ?? result.runs[0]?.id;
        if (runId) openRun(runId);
      }
    } catch (e) { setError(message(e)); }
    finally { writing.current = false; setBusy(''); void refresh(); }
  }
  return {
    state, view, setView, openRun, selectedId, busy, error, offline, queued, notice, refresh,
    stopWaiting: () => {
      setQueued(undefined);
      setNotice('The command may still run. Check Runs before dispatching again.');
    },
    dismiss: () => { setError(''); setNotice(''); },
    changed, conflict, definition: (changed ? draft : state)?.definition, update,
    discard, validationError, validationPending, scheduleDispatch,
    undo: state && past.current.at(-1)?.revision===state.revision ? ()=>travel(past.current,future.current) : undefined,
    redo: state && future.current.at(-1)?.revision===state.revision ? ()=>travel(future.current,past.current) : undefined,
    save: () => draft && !conflict && !validationPending && !validationError && void send('definition',draft),
    dispatch: (data: Record<string,unknown>) => { if (!changed) void send('dispatch',{...data,revision:state?.revision}); },
    control: (action: Exclude<Action,'dispatch'>, run: Run) => void send(action,{id:run.id,version:run.version}),
  };
}
