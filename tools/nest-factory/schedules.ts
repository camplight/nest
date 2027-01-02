type Definition = {
  workflows: {id: string; kind: string; title?: string; schedule?: {enabled: boolean; source: string}}[];
};
export type Dispatch = {workflow: string; sources: {id: string; missing?: string}[]}[];

// A retry can use another workflow of the same role. A successful run for a
// different record or source must never hide an unresolved automatic failure.
export function automaticFailures<R extends {
  workflow:string;kind?:string;source?:string;input?:{id:string};trigger?:string;status:string;
}>(runs:R[]) {
  const seen = new Set<string>();
  return runs.filter(run=>{
    const failed = run.trigger==='automatic' && run.status==='failed';
    if (!run.input?.id || !run.source || (!failed && run.status!=='completed')) return failed;
    const key = JSON.stringify([run.kind ?? run.workflow,run.source,run.input.id]);
    if (seen.has(key)) return false;
    seen.add(key);
    return failed;
  });
}

// Runs arrive newest first. Only the matching workflow and source can clear a missed check.
export function scheduledFailures<R extends {workflow:string;source?:string;trigger?:string;status:string}>(
  runs:R[], workflows:Definition['workflows']
) {
  const active = new Map(workflows.flatMap(w => w.schedule?.enabled ? [[w.id,w.schedule.source] as const] : []));
  return runs.filter(run => {
    if (!run.source || active.get(run.workflow) !== run.source) return false;
    const failed = run.status === 'failed' && run.trigger === 'schedule';
    if (failed || run.status === 'completed') active.delete(run.workflow);
    return failed;
  });
}

function unavailable(definition: Definition, dispatch: Dispatch) {
  const options = new Map(dispatch.map(entry => [entry.workflow, entry.sources]));
  const errors = new Map<string, string>();
  for (const {id, kind, title, schedule} of definition.workflows) {
    if (!schedule?.enabled) continue;
    const source = options.get(id)?.find(s => s.id === schedule.source);
    if (source && !source.missing) continue;
    const reason = source?.missing || 'Choose an available source or disable the schedule.';
    errors.set(`${id}:${kind}:${schedule.source}`, `${title || id} · ${reason}`);
  }
  return errors;
}

// Keep existing offline schedules editable, but prevent a new source or reader from going live unconfigured.
export function scheduleError(saved: {definition: Definition; dispatch: Dispatch}, draft: Definition, options: Dispatch) {
  const missing = unavailable(draft, options);
  if (!missing.size) return '';
  const previous = unavailable(saved.definition, saved.dispatch);
  for (const [key, message] of missing) if (!previous.has(key)) return message;
  return '';
}
