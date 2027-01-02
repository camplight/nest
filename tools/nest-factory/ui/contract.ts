import type { Attachment } from '../media';
// Browser-safe data exposed by a project adapter. Project code runs only on the server.
export type Source = {id:string; title:string; description:string; missing?:string};
export type Schedule = {enabled:boolean; days:number[]; time:string; timezone:string; source:string};
export type Role = {
  id:string; agent:string; title:string; description:string; dispatch:'source'|'record';
  schedule?:Schedule; sources:Source[]; external?:{title:string;label:string;placeholder:string};
  canvas?:{title:string;action:string;output:string;outputAction:string;link:string};
};
export type Project = {
  id:string; title:string; roles:Role[]; notice:string; agents?:string[];
  reports?:{title:string; recordTitle:string; runTitle:string; dispatchTitle:string; producer:string; consumer:string};
};
export type DispatchOptions = {
  workflow:string; allowedAgents?:string[];
  sources:(Source & {submit:string})[];
  external?:{source:string;missing?:string};
};

export type Port = 'next'|'yes'|'no';
export type Field = {
  key:string; label:string; type:'number'|'text'|'textarea'|'select'|'workflow';
  default:string|number; min?:number; max?:number; options?:{value:string;label:string}[]; kind?:string; required?:boolean;
};
export type CatalogItem = {
  action:string; title:string; description:string; agent:string; kinds:string[]; ports:Port[];
  approval?:boolean; fields:Field[]; icon?:string; hint?:string; defaultAssignee?:string;
};
export type Point = {x:number;y:number};
export type Slot = {from:string;port:Port};
export type Stage = {
  assignee?:string;
  id:string;title:string;action:string;approval:boolean;config:Record<string,string|number>;position?:Point;
};
export type Workflow = {
  assignee?:string;
  id:string; title:string; kind:string; entry:string; schedule?:Schedule;
  nodes:Stage[]; edges:(Slot & {to:string})[];
};
export type Definition = {schemaVersion:2;project:string;workflows:Workflow[]};
export type Draft = {revision:string;definition:Definition};

export type Item = {
  id:string;title:string;description?:string;url?:string;meta?:string[];reason?:string;activeRunId?:string;
};
export type Report = {
  id:string; title:string; source:string; sourceTitle:string; startedAt:string; current:boolean;
  target?:string; records:Item[]; skipped:Item[]; description?:string;
  dispatchable?:boolean; attention?:number;
};
export type Panel = {title:string} & (
  {type:'text'|'path'|'diff';value:string} |
  {type:'records';value:Item[]} |
  {type:'media';value:Attachment[]} |
  {type:'checks';value:{name:string;passed:boolean;detail?:string}[]}
);
type Status = 'running'|'waiting'|'failed'|'completed'|'cancelled';
export type Step = {
  assignee?:string; executedBy?:string;
  id:string; action?:string; title:string; agent:string; approval:boolean;
  status:Status|'queued'|'skipped'; output?:{summary?:string;port?:Port;value?:number};
  panels:Panel[]; approvalLabel?:string; approvalHint?:string;
};
export type Run = {
  assignee?:string; pendingAgent?:string;
  id:string; workflow:string; kind:string; title?:string; requestId?:string; requestIds?:string[];
  source:string; sourceTitle:string; trigger?:string; input?:Item; childId?:string;
  status:Status; stage:string; version:string; startedAt:string; revision:string;
  steps:Step[]; error?:string; panels:Panel[]; notice?:string;
  history:{stage:string;at:string;message:string}[];
};
export type State = Draft & {
  project:Project; catalog:CatalogItem[]; dispatch:DispatchOptions[]; repo:string;
  connections:{title:string;ready:boolean}[]; runs:Run[]; reports:Report[];
  engine:{
    schedules?:{workflow:string;nextFireAt:number|null;error?:string}[];
    online:boolean;agents:string[];nextFireAt:number|null;error?:string;
  };
};
