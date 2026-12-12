export type WorkspaceView = 'overview' | 'board' | 'my-work' | 'people';
export type WorkStatus = 'todo' | 'doing' | 'done';
export type BoardGroupBy = 'waterway' | 'status' | 'epic' | 'assignee';

export interface ProjectSummary {
  id: string;
  slug: string;
  name: string;
  code: string;
  description: string;
  isPinned: boolean;
  status: 'ACTIVE' | 'ARCHIVED' | 'INACTIVE';
}

export interface CreateProjectDraft {
  name: string;
  slug: string;
  description: string;
  startDate: string;
  endDate: string;
  templateId: 'standard-kanban' | 'blank';
  members: { userId: string; role: 'MEMBER' }[];
}

export interface RoadmapTaskDraft {
  name: string;
  description: string;
  plannedMonth: string;
  roadmapLaneId: string;
  status: WorkStatus;
  assignees: string[];
  assigneeIds?: string[];
  collaborators: string[];
  startDate: string;
  dueDate: string;
  tags: string[];
}

export type SprintKind = 'sprint' | 'backlog';
export type SprintPhase = 'planned' | 'active' | 'closed' | 'backlog';

export interface ProjectSprint {
  id: string;
  projectId: string;
  name: string;
  kind: SprintKind;
  startDate: string;
  endDate: string;
}

export interface ProjectWaterway {
  id: string;
  projectId: string;
  sprintId: string;
  name: string;
}

export interface MyWorkItem {
  id: string;
  key: string;
  name: string;
  status: WorkStatus;
  dueDate: string;
  sprintId: string;
  sprintName: string;
  sprintKind: SprintKind;
  sprintStartDate: string;
  sprintEndDate: string;
  epic: string;
  tags: string[];
  projectId: string;
  projectSlug: string;
  projectName: string;
}

export interface WorkSubtask {
  title: string;
  done: boolean;
  assignee: string;
  dueDate: string;
}

export interface WorkTimelineEntry {
  author: string;
  content: string;
  time: string;
  mentions?: string[];
}

export interface WorkItem {
  id: string;
  key: string;
  name: string;
  description: string;
  projectId: string;
  projectIds: string[];
  sprintId: string;
  waterwayId: string;
  plannedMonth: string;
  roadmapLaneId: string;
  epic: string;
  status: WorkStatus;
  tags: string[];
  assignees: string[];
  assigneeIds: string[];
  collaborators: string[];
  dependencies: string[];
  subtasks: WorkSubtask[];
  startDate: string;
  dueDate: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  estimateHours: number;
  actualHours: number;
  comments: WorkTimelineEntry[];
  attachments: string[];
  history: WorkTimelineEntry[];
}

export type WorkflowTone = 'brand' | 'info' | 'success' | 'warning' | 'danger' | 'neutral';
export type WorkTagTone =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'indigo'
  | 'purple'
  | 'lavender'
  | 'pink';

export const WORKFLOW_TONES: readonly WorkflowTone[] = [
  'brand',
  'info',
  'success',
  'warning',
  'danger',
  'neutral',
];

export const WORKFLOW_TONE_LABELS: Record<WorkflowTone, string> = {
  brand: '品牌藍',
  info: '資訊藍',
  success: '成功綠',
  warning: '提醒橘',
  danger: '警示紅',
  neutral: '中性灰',
};

export const WORK_TAG_TONES: readonly WorkTagTone[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'indigo',
  'purple',
  'lavender',
  'pink',
];

export const WORK_TAG_TONE_LABELS: Record<WorkTagTone, string> = {
  red: '紅',
  orange: '橙',
  yellow: '黃',
  green: '綠',
  blue: '藍',
  indigo: '靛',
  purple: '紫',
  lavender: '粉紫',
  pink: '粉紅',
};

export interface ProjectWorkflow {
  id: string;
  projectId: string;
  name: string;
  tone: WorkflowTone;
}

export interface WorkflowDraft {
  name: string;
  tone: WorkflowTone;
}

export interface CreateWorkItemDraft {
  name: string;
  projectId: string;
  sprintId: string;
  waterwayId: string;
  epic: string;
  status: WorkStatus;
  assignees: string[];
  assigneeIds?: string[];
}

export interface ProjectAllocation {
  projectId: string;
  role: string;
  percentage: number;
}

export interface ProjectMember {
  id: string;
  name: string;
  title: string;
  email: string;
  allocations: ProjectAllocation[];
}

export interface BoardGroup {
  value: string;
  label: string;
  items: WorkItem[];
}

export interface ProjectBoardSnapshot {
  projectId: string;
  currentUserName: string;
  currentUserEmployeeNumber: string;
  version: number;
  workflows: ProjectWorkflow[];
  workItems: WorkItem[];
  sprints: ProjectSprint[];
  waterways: ProjectWaterway[];
  tagTones: Readonly<Record<string, WorkTagTone>>;
  members: ProjectMember[];
}

export type ProjectBoardSave = Omit<
  ProjectBoardSnapshot,
  'currentUserName' | 'currentUserEmployeeNumber' | 'members'
>;
