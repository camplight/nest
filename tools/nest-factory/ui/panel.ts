import { automaticFailures,scheduledFailures } from '../schedules';
import type { Report, Run, Workflow } from './contract';

// A card opens a view. Only a separate, explicit action can dispatch or approve.
export function panelEntry(search:string) {
  const params = new URLSearchParams(search);
  const kind = params.get('panel');
  const role = params.get('role');
  if (!role || !/^[a-z][a-z0-9_-]{0,63}$/.test(role)) return;
  if (kind!=='source' && kind!=='record' && kind!=='review' && kind!=='inbox') return;
  return {kind,role,view:kind==='review'?'Runs':kind==='inbox'?'Reports':'Canvas'} as const;
}

export function attentionRuns(runs:Run[],flows:Workflow[]) {
  return [...runs.filter(r=>r.status==='waiting'),...automaticFailures(runs),...scheduledFailures(runs,flows)];
}

export function panelRun(runs:Run[],role:string,id?:string,flows:Workflow[]=[]) {
  if (id) return runs.find(run=>run.id===id);
  const own = runs.filter(run=>(run.kind ?? run.workflow)===role);
  return attentionRuns(own,flows)[0] ?? own.find(run=>run.status==='running') ?? own[0];
}

// Keep the project's newest-first order within each group. An archived alert cannot displace a current report.
export function panelReports(reports:Report[],runs:Run[],role:string) {
  const ids = new Set(runs.filter(r=>(r.kind ?? r.workflow)===role).map(r=>r.id));
  const rank = (r:Report) => !r.current ? 2 : r.attention ? 0 : 1;
  return reports.filter(r=>ids.has(r.id)).sort((a,b)=>rank(a)-rank(b));
}
