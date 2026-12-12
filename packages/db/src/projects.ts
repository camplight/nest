import type Database from 'better-sqlite3';
import { createChatPreferenceStore } from './chat-preferences';
import type { Project, Task, Deliverable, Review } from '../../schemas/src/projects';

export function createProjectStore(db: Database.Database) {
  const chatPreferences = createChatPreferenceStore(db);
  const projectColumns = 'id, owner_id AS ownerId, channel_id AS channelId, name, description, created_at AS createdAt, collaboration';
  function project(id: string) { return db.prepare(`SELECT ${projectColumns} FROM product_projects WHERE id=?`).get(id) as Project | undefined; }
  function projects(ownerId: string, teamChannels:string[]=[], publicChannels:string[]=[]) {
    const shared=teamChannels.length?` OR (collaboration='team' AND channel_id IN (${teamChannels.map(()=>'?').join(',')}))`:'';
    const publicShared=publicChannels.length?` OR channel_id IN (${publicChannels.map(()=>'?').join(',')})`:'';
    const values=db.prepare(`SELECT ${projectColumns} FROM product_projects WHERE owner_id=?${shared}${publicShared}`).all(ownerId,...teamChannels,...publicChannels) as Project[];
    return values.map(value=>personalize(value,ownerId)).sort((a,b)=>Number(b.starred)-Number(a.starred)||b.lastActivityAt-a.lastActivityAt||a.id.localeCompare(b.id));
  }
  function personalize(value:Project,humanId:string) {
    const preference=db.prepare('SELECT starred,last_visited_at FROM product_chat_preferences WHERE human_id=? AND channel_id=?').get(humanId,value.channelId) as {starred:number;last_visited_at:number}|undefined;
    const receipt=db.prepare('SELECT MAX(delivered_at) AS at FROM product_message_requests WHERE channel_id=? AND sender_id=?').get(value.channelId,humanId) as {at:number|null};
    return {...value,starred:!!preference?.starred,lastActivityAt:Math.max(value.createdAt,preference?.last_visited_at??0,receipt.at??0)};
  }
  function channelOf(projectId:string) { return (db.prepare('SELECT channel_id AS channelId FROM product_projects WHERE id=?').get(projectId) as {channelId:string}|undefined)?.channelId; }
  function recordActivity(projectId:string,humanId:string,at=Date.now()) {
    const channelId=channelOf(projectId);
    if(!channelId)return;
    chatPreferences.recordVisit(humanId,channelId,at);
  }
  function setStarred(projectId:string,humanId:string,starred:boolean) {
    const value=project(projectId)!;
    chatPreferences.setStarred(humanId,value.channelId,starred);
    return personalize(value,humanId);
  }
  /** Product project (id, name) per chat channel, for the given channels only. */
  function byChannels(channelIds: string[]) {
    const found = new Map<string, { id: string; name: string }>();
    for (let i = 0; i < channelIds.length; i += 200) {
      const chunk = channelIds.slice(i, i + 200);
      const rows = db.prepare(`SELECT channel_id AS channelId, id, name FROM product_projects WHERE channel_id IN (${chunk.map(() => '?').join(',')}) ORDER BY created_at`).all(...chunk) as { channelId: string; id: string; name: string }[];
      for (const r of rows) if (!found.has(r.channelId)) found.set(r.channelId, { id: r.id, name: r.name });
    }
    return found;
  }
  function task(id: string) {
    const row = db.prepare('SELECT data_json FROM product_tasks WHERE id=?').get(id) as {data_json: string} | undefined;
    return row ? JSON.parse(row.data_json) as Task : undefined;
  }
  function audit(type: string, actor: string, payload: unknown) {
    db.prepare('INSERT INTO product_audit(type,actor_id,payload_json,created_at) VALUES (?,?,?,?)').run(type,actor,JSON.stringify(payload),Date.now());
  }
  function createProject(value: Project) {
    db.transaction(() => {
      db.prepare('INSERT INTO product_projects(id,owner_id,channel_id,name,description,created_at,collaboration) VALUES (?,?,?,?,?,?,?)').run(value.id,value.ownerId,value.channelId,value.name,value.description,value.createdAt,value.collaboration??'private');
      audit('audit.project.created',value.ownerId,{projectId:value.id});
    })();
    return value;
  }
  function canNameProject(id:string) {
    return !db.prepare("SELECT 1 FROM product_audit WHERE type IN ('audit.project.updated','audit.project.naming.applied') AND json_extract(payload_json,'$.projectId')=? LIMIT 1").get(id);
  }
  function openingMessage(project:Project,requestId:string) {
    return db.prepare('SELECT event_id AS eventId FROM product_message_requests WHERE id=? AND sender_id=? AND channel_id=? AND delivered_at IS NOT NULL').get(requestId,project.ownerId,project.channelId) as {eventId:string}|undefined;
  }
  function updateProject(id:string,ownerId:string,value:{name:string;description:string},expected:{name:string;description:string},source:'human'|'ai'='human') {
    return db.transaction(()=>{
      if(source==='ai'&&!canNameProject(id))return null;
      const changed=db.prepare('UPDATE product_projects SET name=?,description=? WHERE id=? AND owner_id=? AND name=? AND description=?').run(value.name,value.description,id,ownerId,expected.name,expected.description).changes;
      if(!changed)return null;
      if(source==='human')recordActivity(id,ownerId);
      audit(source==='ai'?'audit.project.naming.applied':'audit.project.updated',ownerId,{projectId:id});
      return project(id)!;
    })();
  }
  function createTask(value: Task, actor: string) {
    db.transaction(() => {
      db.prepare('INSERT INTO product_tasks VALUES (?,?,?,?)').run(value.id,value.projectId,value.version,JSON.stringify(value));
      recordActivity(value.projectId,actor);
      audit('audit.task.created',actor,{taskId:value.id,projectId:value.projectId});
    })();
    return value;
  }
  // Async engine calls finish before this transaction. Compare-and-swap rejects
  // stale submissions/reviews and preserves an immutable audit trail.
  function changeTask(previous: Task, next: Task, actor: string, extra?: {deliverable?: Deliverable; review?: Review}) {
    return db.transaction(() => {
      const result = db.prepare('UPDATE product_tasks SET version=?,data_json=? WHERE id=? AND version=?')
        .run(next.version,JSON.stringify(next),previous.id,previous.version);
      if (!result.changes) return false;
      const d = extra?.deliverable;
      if (d) db.prepare('INSERT INTO product_deliverables VALUES (?,?,?,?,?,?,?)').run(d.id,d.taskId,d.attempt,d.eventId,d.text,d.submittedBy,d.createdAt);
      const r = extra?.review;
      if (r) db.prepare('INSERT INTO product_reviews VALUES (?,?,?,?,?,?,?)').run(r.id,r.taskId,r.deliverableId,r.decision,r.feedback,r.reviewerId,r.createdAt);
      recordActivity(next.projectId,actor);
      audit(`audit.task.${next.status}`,actor,{taskId:next.id,attempt:next.attempt,version:next.version});
      return true;
    })();
  }
  function tasks(projectId: string) {
    return (db.prepare('SELECT data_json FROM product_tasks WHERE project_id=? ORDER BY rowid').all(projectId) as {data_json:string}[]).map(row => JSON.parse(row.data_json) as Task);
  }
  function detail(value: Project) {
    const deliverables = db.prepare('SELECT d.id,d.task_id AS taskId,d.attempt,d.event_id AS eventId,d.text,d.submitted_by AS submittedBy,d.created_at AS createdAt FROM product_deliverables d JOIN product_tasks t ON t.id=d.task_id WHERE t.project_id=? ORDER BY d.created_at').all(value.id) as Deliverable[];
    const reviews = db.prepare('SELECT r.id,r.task_id AS taskId,r.deliverable_id AS deliverableId,r.decision,r.feedback,r.reviewer_id AS reviewerId,r.created_at AS createdAt FROM product_reviews r JOIN product_tasks t ON t.id=r.task_id WHERE t.project_id=? ORDER BY r.created_at').all(value.id) as Review[];
    return {...value,tasks:tasks(value.id),deliverables,reviews};
  }
  return {personalize,recordActivity,setStarred,project,projects,byChannels,task,tasks,createProject,updateProject,canNameProject,openingMessage,createTask,changeTask,detail};
}
