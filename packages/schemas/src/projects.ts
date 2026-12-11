import { z } from 'zod';
export const ProjectMemberSchema = z.object({
  subscriberType: z.enum(['HUMAN','AGENT']), subscriberId: z.string().trim().min(1).max(200),
}).strict();
export type ProjectMember = z.infer<typeof ProjectMemberSchema>;
export type ProjectMemberOption = ProjectMember & {description?:string};
export const NewProjectSchema = z.object({
  id: z.string().uuid(), name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(4000).default(''), channelId: z.string().min(1).max(200).optional(),
  members: z.array(ProjectMemberSchema).max(50).default([]),
  collaboration: z.enum(['private','team']).default('private'),
  /** Adds the creator's own agent, resolved by the server, when no agent is in `members`. */
  withPersonalAgent: z.literal(true).optional(),
}).strict();
export const NewTaskSchema = z.object({
  id: z.string().uuid(), title: z.string().trim().min(1).max(200),
  instructions: z.string().trim().min(1).max(12000), acceptanceCriteria: z.string().trim().min(1).max(8000),
  agentName: z.string().trim().min(1).max(200),
}).strict();
export const TaskActionSchema = z.object({version: z.number().int().nonnegative()}).strict();
export const SubmitDeliverableSchema = TaskActionSchema.extend({eventId: z.string().min(1).max(200)});
export const ReviewSchema = TaskActionSchema.extend({decision: z.enum(['approve', 'request_changes']), feedback: z.string().trim().max(8000).default('')})
  .refine(value => value.decision !== 'request_changes' || value.feedback.length > 0, 'Feedback is required when requesting changes');
export type Project = {
  starred?: boolean; lastActivityAt?: number;
  id: string; ownerId: string; channelId: string; name: string; description: string; createdAt: number; collaboration?:'private'|'team';
  /** The project's chat is archived: listed after the others and readable, closed to edits until unarchived. */
  archived?: boolean};
export type Task = z.infer<typeof NewTaskSchema> & {
  projectId: string; version: number; status: 'queued' | 'working' | 'needs_review' | 'changes_requested' | 'done';
  attempt: number; dispatchEventId: string | null; dispatchedAt: number | null;
  feedback: string; deliverableId: string | null; createdAt: number; updatedAt: number;
};
export type Deliverable = {id: string; taskId: string; attempt: number; eventId: string; text: string; submittedBy: string; createdAt: number};
export type Review = {id: string; taskId: string; deliverableId: string; decision: 'approve' | 'request_changes'; feedback: string; reviewerId: string; createdAt: number};
export type ProjectDetail = Project & {tasks: Task[]; deliverables: Deliverable[]; reviews: Review[]};

export const CreateProjectAccessRequestSchema = z.object({id: z.string().uuid()}).strict();
export const ProjectAccessDecisionSchema = z.object({decision: z.enum(['approve', 'deny'])}).strict();
export type ProjectAccessRequestStatus = 'pending' | 'approving' | 'approved' | 'denied';
export type ProjectAccessRequest = {
  id: string;
  projectId: string;
  requesterId: string;
  requesterUsername: string;
  status: ProjectAccessRequestStatus;
  createdAt: number;
  decisionStartedAt: number | null;
  decidedAt: number | null;
  decidedBy: string | null;
};
export type ProjectAccessRequesterState =
  | {status: 'member'}
  | {status: 'requestable'}
  | {status: 'pending'; request: Pick<ProjectAccessRequest, 'id' | 'createdAt'>}
  | {status: 'denied'; request: Pick<ProjectAccessRequest, 'id' | 'decidedAt'>};
export type ProjectAccessNotification = {
  id: string;
  projectId: string;
  projectName: string;
  projectCollaboration: 'private' | 'team';
  requesterId: string;
  requesterUsername: string;
  requesterAvailable: boolean;
  status: 'pending' | 'approving';
  createdAt: number;
};

// Product summaries only. Engine channels/agents remain authoritative upstream.
export type ProjectOverview = {
  project: Project; totalTasks: number; finishedTasks: number; needsReview: number;
  changesRequested: number; workingTasks: number; assignedAgents: number;
};
export type DashboardTask = Pick<Task, 'id' | 'projectId' | 'title' | 'agentName' | 'updatedAt' | 'status'>;
export type ProjectDashboard = {
  projects: ProjectOverview[];
  tasks: {total: number; finished: number; needsReview: number; changesRequested: number};
  reviews: DashboardTask[];
  changes: DashboardTask[];
};

export const ProjectSettingsSchema=z.object({
  name:NewProjectSchema.shape.name,
  description:NewProjectSchema.shape.description,
  expected:z.object({name:z.string(),description:z.string()}).strict(),
}).strict();

export const ProjectNamingSchema=z.object({messageRequestId:z.string().uuid(),expected:ProjectSettingsSchema.shape.expected}).strict();
