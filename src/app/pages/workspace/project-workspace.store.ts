import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { ProjectBoardConflictError, ProjectNavigationApiService } from '../../core/project-navigation-api.service';
import type { CreatedProject, ProjectPortfolioItem } from '../../core/project-portfolio.model';
import type {
  BoardGroupBy,
  CreateProjectDraft,
  CreateWorkItemDraft,
  ProjectMember,
  ProjectBoardSave,
  ProjectBoardSnapshot,
  ProjectSprint,
  ProjectSummary,
  ProjectWaterway,
  ProjectWorkflow,
  RoadmapTaskDraft,
  SprintPhase,
  WorkflowDraft,
  WorkItem,
  WorkStatus,
  WorkTagTone,
} from './project-workspace.model';

@Injectable({ providedIn: 'root' })
export class ProjectWorkspaceStore {
  private readonly projectNavigationApi = inject(ProjectNavigationApiService);
  private projectNavigationRequest: Promise<void> | null = null;
  private readonly loadedBoardIds = new Set<string>();
  private readonly boardLoadRequests = new Map<string, Promise<void>>();
  private readonly boardSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly boardSaveChains = new Map<string, Promise<void>>();
  private readonly savedBoardSnapshots = new Map<string, string>();
  private readonly boardSaveSequences = new Map<string, number>();
  private readonly boardVersions = new Map<string, number>();
  private applyingBoardSnapshot = false;

  readonly projects = signal<ProjectSummary[]>([]);

  readonly sprints = signal<ProjectSprint[]>([]);
  readonly waterways = signal<ProjectWaterway[]>([]);
  readonly workflows = signal<ProjectWorkflow[]>([]);
  readonly members: ProjectMember[] = [];

  currentUserName = '';
  currentUserEmployeeNumber = '';
  readonly currentProjectId = signal('');
  readonly currentSprintId = signal('');
  readonly selectedWorkItemId = signal<string | null>(null);
  readonly notification = signal('');
  readonly workItems = signal<WorkItem[]>([]);
  readonly tagTones = signal<Readonly<Record<string, WorkTagTone>>>({});
  readonly boardConflicts = signal<ReadonlySet<string>>(new Set());

  readonly currentProject = computed(() => this.projectById(this.currentProjectId()));
  readonly currentProjectReadOnly = computed(() =>
    this.projects().find((project) => project.id === this.currentProjectId())?.status === 'ARCHIVED',
  );
  readonly boardConflict = computed(() => this.boardConflicts().has(this.currentProjectId()));
  readonly currentProjectSprints = computed(() => this.sprints().filter((sprint) => sprint.projectId === this.currentProjectId()));
  readonly currentProjectWaterways = computed(() => this.waterwaysForSprint(this.currentSprintId()));
  readonly selectedWorkItem = computed(() => {
    const selectedId = this.selectedWorkItemId();
    return this.workItems().find((item) => item.id === selectedId) ?? null;
  });
  readonly myWorkItems = computed(() => this.workItems().filter((item) => {
    if (!this.currentUserEmployeeNumber) return item.assignees.includes(this.currentUserName);
    if (item.assigneeIds.some((id) => !!id)) {
      return item.assigneeIds.includes(this.currentUserEmployeeNumber);
    }
    return item.assignees.includes(this.currentUserName);
  }));
  private notificationTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const projectId = this.currentProjectId();
      const snapshot = projectId ? this.boardSaveSnapshot(projectId) : null;
      if (!snapshot || !this.loadedBoardIds.has(projectId) || this.applyingBoardSnapshot) return;
      if (this.boardConflicts().has(projectId)) return;
      const serialized = this.boardSnapshotKey(snapshot);
      if (this.savedBoardSnapshots.get(projectId) === serialized) return;
      this.scheduleBoardSave(projectId);
    });
  }

  showNotification(message: string): void {
    if (this.notificationTimer) clearTimeout(this.notificationTimer);
    this.notification.set(message);
    this.notificationTimer = setTimeout(() => this.notification.set(''), 4000);
  }

  async loadProjectNavigation(): Promise<void> {
    if (this.projectNavigationRequest) return this.projectNavigationRequest;
    this.projectNavigationRequest = this.refreshProjectNavigation();
    return this.projectNavigationRequest;
  }

  replaceProjectNavigation(projects: readonly {
    id: string;
    slug: string;
    name: string;
    isPinned: boolean;
    status: 'ACTIVE';
  }[]): void {
    const currentProjects = new Map(this.projects().map((project) => [project.id, project]));
    const archivedProjects = this.projects().filter((project) => project.status === 'ARCHIVED');
    this.projects.set([
      ...projects.map((project) => {
        const current = currentProjects.get(project.id);
        return {
          ...project,
          code: current?.code ?? project.slug.toUpperCase(),
          description: current?.description ?? '尚無專案說明。',
        };
      }),
      ...archivedProjects,
    ]);
  }

  upsertPortfolioProject(project: ProjectPortfolioItem): ProjectSummary {
    const summary: ProjectSummary = {
      id: project.id,
      slug: project.slug,
      name: project.name,
      code: project.slug.toUpperCase(),
      description: project.description || '尚無專案說明。',
      isPinned: project.isPinned,
      status: project.status,
    };
    this.projects.update((projects) => [summary, ...projects.filter((item) => item.id !== summary.id)]);
    return summary;
  }

  projectBySlug(projectSlug: string): ProjectSummary | undefined {
    return this.projects().find((project) => project.slug === projectSlug);
  }

  selectProject(projectId: string): void {
    if (projectId !== this.currentProjectId()) {
      this.currentProjectId.set(projectId);
      this.currentSprintId.set(this.sprints().find((sprint) => sprint.projectId === projectId)?.id ?? '');
    }
    void this.loadProjectBoard(projectId);
  }

  createProject(draft: CreateProjectDraft): ProjectSummary {
    const projectId = this.uniqueProjectId(draft.slug);
    return this.registerCreatedProject({ id: projectId, slug: draft.slug, name: draft.name.trim() }, draft);
  }

  registerCreatedProject(created: CreatedProject, draft: CreateProjectDraft): ProjectSummary {
    const existing = this.projects().find((project) => project.id === created.id || project.slug === created.slug);
    if (existing) return existing;
    const project: ProjectSummary = {
      id: created.id,
      slug: created.slug,
      name: created.name,
      code: created.slug.toUpperCase(),
      description: draft.description.trim() || '尚無專案說明。',
      isPinned: false,
      status: 'ACTIVE',
    };
    const projectId = project.id;
    const firstSprintId = `${projectId}-s1`;
    const today = new Date();
    this.projects.update((projects) => [...projects, project]);
    this.sprints.update((sprints) => [
      ...sprints,
      {
        id: firstSprintId,
        projectId,
        name: 'Sprint 1',
        kind: 'sprint',
        startDate: toIsoDate(today),
        endDate: toIsoDate(addDays(today, 13)),
      },
      { id: `${projectId}-backlog`, projectId, name: 'Backlog', kind: 'backlog', startDate: '', endDate: '' },
    ]);
    this.waterways.update((waterways) => [
      ...waterways,
      { id: `${firstSprintId}-general`, projectId, sprintId: firstSprintId, name: '一般水道' },
      { id: `${projectId}-backlog-general`, projectId, sprintId: `${projectId}-backlog`, name: '一般水道' },
    ]);
    this.currentProjectId.set(projectId);
    this.currentSprintId.set(firstSprintId);
    void this.loadProjectBoard(projectId);
    return project;
  }

  selectSprint(sprintId: string): void {
    this.currentSprintId.set(sprintId);
  }

  createWaterway(projectId: string, sprintId: string, name: string): ProjectWaterway {
    const base = name.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '') || 'waterway';
    let id = `${sprintId}-${base}`;
    let suffix = 2;
    while (this.waterways().some((waterway) => waterway.id === id)) {
      id = `${sprintId}-${base}-${suffix}`;
      suffix += 1;
    }
    const waterway: ProjectWaterway = { id, projectId, sprintId, name: name.trim() };
    this.waterways.update((waterways) => [...waterways, waterway]);
    return waterway;
  }

  waterwaysForSprint(sprintId: string): ProjectWaterway[] {
    return this.waterways().filter((waterway) => waterway.sprintId === sprintId);
  }

  workflowsForProject(projectId: string): ProjectWorkflow[] {
    return this.workflows().filter((workflow) => workflow.projectId === projectId);
  }

  createWorkflow(projectId: string, draft: WorkflowDraft): ProjectWorkflow {
    const name = draft.name.trim();
    const base = name.toLocaleLowerCase('zh-Hant').replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '') || 'workflow';
    let id = `workflow-${projectId}-${base}`;
    let suffix = 2;
    while (this.workflows().some((workflow) => workflow.id === id)) {
      id = `workflow-${projectId}-${base}-${suffix}`;
      suffix += 1;
    }
    const workflow: ProjectWorkflow = {
      id,
      projectId,
      name,
      tone: draft.tone,
    };
    this.workflows.update((workflows) => [...workflows, workflow]);
    return workflow;
  }

  updateWorkflow(workflowId: string, draft: WorkflowDraft): void {
    const name = draft.name.trim();
    if (!name) return;
    this.workflows.update((workflows) => workflows.map((workflow) => {
      if (workflow.id !== workflowId) return workflow;
      return { ...workflow, name, tone: draft.tone };
    }));
  }

  deleteWorkflow(workflowId: string): void {
    if (!this.workflows().some((workflow) => workflow.id === workflowId)) return;
    this.workflows.update((workflows) => workflows.filter((workflow) => workflow.id !== workflowId));
    this.workItems.update((items) => items.map((item) => {
      if (item.roadmapLaneId !== workflowId) return item;
      return this.withLatestUpdate({ ...item, roadmapLaneId: '' });
    }));
  }

  createWorkItem(draft: CreateWorkItemDraft): WorkItem {
    const project = this.projectById(draft.projectId);
    const key = this.nextWorkItemKey(project.code);
    const createdAt = toLocalDateTime(new Date());
    const workItem: WorkItem = {
      id: key.toLowerCase(),
      key,
      name: draft.name.trim(),
      description: '尚無描述。',
      projectId: draft.projectId,
      projectIds: [draft.projectId],
      sprintId: draft.sprintId,
      waterwayId: draft.waterwayId,
      plannedMonth: '',
      roadmapLaneId: '',
      epic: draft.epic,
      status: draft.status,
      tags: [],
      ...this.assigneeFields(draft.assignees, draft.assigneeIds),
      collaborators: [],
      dependencies: [],
      subtasks: [],
      startDate: toIsoDate(new Date()),
      dueDate: '',
      createdAt,
      createdBy: this.currentUserName,
      updatedAt: createdAt,
      updatedBy: this.currentUserName,
      estimateHours: 0,
      actualHours: 0,
      comments: [],
      attachments: [],
      history: [{ author: '系統', content: '建立工作單', time: '今天' }],
    };
    this.workItems.update((items) => [...items, workItem]);
    return workItem;
  }

  openWorkItem(workItemId: string): void {
    this.selectedWorkItemId.set(workItemId);
  }

  async openProjectWorkItem(projectId: string, workItemId: string): Promise<void> {
    if (projectId !== this.currentProjectId()) this.currentProjectId.set(projectId);
    await this.loadProjectBoard(projectId);
    this.selectedWorkItemId.set(workItemId);
  }

  closeWorkItem(): void {
    this.selectedWorkItemId.set(null);
  }

  moveWorkItem(workItemId: string, groupBy: BoardGroupBy, targetValue: string): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      const next = groupBy === 'waterway'
        ? { ...item, waterwayId: targetValue }
        : groupBy === 'status'
          ? { ...item, status: targetValue as WorkStatus }
          : groupBy === 'epic'
            ? { ...item, epic: targetValue }
            : {
                ...item,
                ...this.assigneeUpdate(targetValue === '未指派' ? [] : [targetValue]),
              };
      return this.withLatestUpdate(next);
    }));
  }

  updateWorkItemStatus(workItemId: string, status: string): void {
    this.moveWorkItem(workItemId, 'status', status);
  }

  setWorkItemAssignees(workItemId: string, assignees: readonly string[]): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        ...this.assigneeUpdate(assignees),
      });
    }));
  }

  setWorkItemAssigneeIds(workItemId: string, memberIds: readonly string[]): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        ...this.assigneeUpdateFromIds(memberIds),
      });
    }));
  }

  setWorkItemAttachments(workItemId: string, attachments: readonly string[]): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        attachments: [...new Set(attachments.map((name) => name.trim()).filter(Boolean))],
      });
    }));
  }

  addWorkItemAssignee(workItemId: string, assignee: string): void {
    const next = assignee.trim();
    if (!next || next === '未指派') return;
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId || item.assignees.includes(next)) return item;
      return this.withLatestUpdate({
        ...item,
        ...this.assigneeUpdate([...item.assignees, next]),
      });
    }));
  }

  removeWorkItemAssignee(workItemId: string, assignee: string): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        ...this.assigneeUpdate(item.assignees.filter((name) => name !== assignee)),
      });
    }));
  }

  moveWorkItemAssignee(workItemId: string, fromAssignee: string, toAssignee: string): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      const names = this.moveAssigneeList(item.assignees, fromAssignee, toAssignee);
      return this.withLatestUpdate({ ...item, ...this.assigneeUpdate(names) });
    }));
  }

  moveWorkItemToTag(workItemId: string, tag: string): void {
    const nextTag = tag.trim();
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      if (!nextTag) return this.withLatestUpdate({ ...item, tags: [] });
      this.ensureTagTone(nextTag);
      const rest = item.tags.filter((current) => current !== nextTag);
      return this.withLatestUpdate({ ...item, tags: [nextTag, ...rest] });
    }));
  }

  updateWorkItemDueDate(workItemId: string, dueDate: string): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({ ...item, dueDate });
    }));
  }

  toggleWorkItemSubtask(workItemId: string, subtaskIndex: number, done: boolean): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      if (subtaskIndex < 0 || subtaskIndex >= item.subtasks.length) return item;
      const subtasks = item.subtasks.map((subtask, index) =>
        index === subtaskIndex ? { ...subtask, done } : subtask);
      return this.withLatestUpdate({ ...item, subtasks });
    }));
  }

  addWorkItemSubtask(
    workItemId: string,
    title: string,
    assignee = '',
    dueDate = '',
  ): void {
    const nextTitle = title.trim();
    if (!nextTitle) return;
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        subtasks: [
          ...item.subtasks,
          {
            title: nextTitle,
            done: false,
            assignee: assignee.trim(),
            dueDate: dueDate.trim(),
          },
        ],
      });
    }));
  }

  updateWorkItemSubtask(
    workItemId: string,
    subtaskIndex: number,
    patch: { title?: string; assignee?: string; dueDate?: string; done?: boolean },
  ): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      if (subtaskIndex < 0 || subtaskIndex >= item.subtasks.length) return item;
      const subtasks = item.subtasks.map((subtask, index) => {
        if (index !== subtaskIndex) return subtask;
        return {
          title: patch.title === undefined ? subtask.title : patch.title.trim(),
          done: patch.done === undefined ? subtask.done : patch.done,
          assignee: patch.assignee === undefined ? subtask.assignee : patch.assignee.trim(),
          dueDate: patch.dueDate === undefined ? subtask.dueDate : patch.dueDate.trim(),
        };
      });
      return this.withLatestUpdate({ ...item, subtasks });
    }));
  }

  setWorkItemCollaborators(workItemId: string, collaborators: readonly string[]): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        collaborators: this.normalizeAssignees(collaborators),
      });
    }));
  }

  updateWorkItemStartDate(workItemId: string, startDate: string): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({ ...item, startDate });
    }));
  }

  setWorkItemProjectIds(workItemId: string, projectIds: readonly string[]): void {
    const normalized = [...new Set(projectIds.map((id) => id.trim()).filter(Boolean))];
    if (!normalized.length) return;
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      const nextIds = normalized.includes(item.projectId)
        ? normalized
        : [item.projectId, ...normalized];
      return this.withLatestUpdate({
        ...item,
        projectIds: nextIds,
        history: [
          ...item.history,
          {
            author: this.currentUserName,
            content: `專案掛載更新為 ${nextIds.length} 個專案`,
            time: '剛剛',
          },
        ],
      });
    }));
  }

  setWorkItemDependencies(workItemId: string, dependencyIds: readonly string[]): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      const dependencies = [...new Set(
        dependencyIds
          .map((id) => id.trim())
          .filter((id) => id && id !== workItemId),
      )];
      return this.withLatestUpdate({ ...item, dependencies });
    }));
  }

  addWorkItemComment(workItemId: string, content: string, mentions: readonly string[] = []): void {
    const nextContent = content.trim();
    if (!nextContent) return;
    const mentionNames = this.normalizeAssignees(mentions);
    const mentionNote = mentionNames.length
      ? `（提及 ${mentionNames.map((name) => `@${name}`).join(' ')}）`
      : '';
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        comments: [
          ...item.comments,
          {
            author: this.currentUserName,
            content: nextContent,
            time: '剛剛',
            mentions: mentionNames,
          },
        ],
        history: [
          ...item.history,
          {
            author: this.currentUserName,
            content: `新增留言${mentionNote}`,
            time: '剛剛',
            mentions: mentionNames,
          },
        ],
      });
    }));
  }

  addWorkItemTag(workItemId: string, tag: string): void {
    const nextTag = tag.trim();
    if (!nextTag) return;
    this.ensureTagTone(nextTag);
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId || item.tags.includes(nextTag)) return item;
      return this.withLatestUpdate({ ...item, tags: [...item.tags, nextTag] });
    }));
  }

  removeWorkItemTag(workItemId: string, tag: string): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({ ...item, tags: item.tags.filter((current) => current !== tag) });
    }));
  }

  toneForTag(tag: string): WorkTagTone {
    return this.tagTones()[tag] ?? defaultToneForTag(tag);
  }

  updateTagTone(tag: string, tone: WorkTagTone): void {
    const nextTag = tag.trim();
    if (!nextTag) return;
    this.tagTones.update((tones) => ({ ...tones, [nextTag]: tone }));
  }

  private ensureTagTone(tag: string): void {
    if (this.tagTones()[tag]) return;
    this.tagTones.update((tones) => ({ ...tones, [tag]: defaultToneForTag(tag) }));
  }

  updateWorkItemSprint(workItemId: string, sprintId: string): void {
    const sprint = this.sprintById(sprintId);
    if (!sprint) return;
    const fallbackWaterwayId = this.waterwaysForSprint(sprintId)[0]?.id ?? '';
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId || item.sprintId === sprintId) return item;
      return this.withLatestUpdate({
        ...item,
        sprintId,
        waterwayId: fallbackWaterwayId || item.waterwayId,
        history: [...item.history, { author: '系統', content: `排程調整為「${sprint.name}」`, time: '今天' }],
      });
    }));
  }

  updateWorkItemEpic(workItemId: string, epic: string): void {
    this.moveWorkItem(workItemId, 'epic', epic);
  }

  updateWorkItemWaterway(workItemId: string, waterwayId: string): void {
    this.moveWorkItem(workItemId, 'waterway', waterwayId);
  }

  createRoadmapWorkItem(projectId: string, draft: RoadmapTaskDraft): WorkItem {
    const project = this.projectById(projectId);
    const sequence = this.nextWorkItemSequence(project.code);
    const key = `${project.code}-${sequence}`;
    const createdAt = toLocalDateTime(new Date());
    for (const tag of draft.tags) this.ensureTagTone(tag);
    const item: WorkItem = {
      id: key.toLowerCase(),
      key,
      name: draft.name.trim(),
      description: draft.description.trim(),
      projectId,
      projectIds: [projectId],
      sprintId: this.currentProjectSprints()[0]?.id ?? '',
      waterwayId: this.currentProjectWaterways()[0]?.id ?? '',
      plannedMonth: draft.plannedMonth,
      roadmapLaneId: draft.roadmapLaneId,
      epic: '未分類',
      status: draft.status,
      tags: [...draft.tags],
      ...this.assigneeFields(draft.assignees, draft.assigneeIds),
      collaborators: this.normalizeAssignees(draft.collaborators),
      dependencies: [],
      subtasks: [],
      startDate: draft.startDate,
      dueDate: draft.dueDate,
      createdAt,
      createdBy: this.currentUserName,
      updatedAt: createdAt,
      updatedBy: this.currentUserName,
      estimateHours: 0,
      actualHours: 0,
      comments: [],
      attachments: [],
      history: [{ author: '系統', content: '工作單建立', time: '剛剛' }],
    };
    this.workItems.update((items) => [...items, item]);
    return item;
  }

  updateRoadmapWorkItem(workItemId: string, draft: RoadmapTaskDraft): void {
    for (const tag of draft.tags) this.ensureTagTone(tag);
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      return this.withLatestUpdate({
        ...item,
        name: draft.name.trim(),
        description: draft.description.trim(),
        plannedMonth: draft.plannedMonth,
        roadmapLaneId: draft.roadmapLaneId,
        status: draft.status,
        ...this.assigneeFields(draft.assignees, draft.assigneeIds),
        collaborators: this.normalizeAssignees(draft.collaborators),
        startDate: draft.startDate,
        dueDate: draft.dueDate,
        tags: [...draft.tags],
      });
    }));
  }

  moveRoadmapWorkItem(workItemId: string, target: string): void {
    this.workItems.update((items) => items.map((item) => {
      if (item.id !== workItemId) return item;
      if (target === 'uncategorized' || target === 'unplanned') {
        return this.withLatestUpdate({ ...item, roadmapLaneId: '' });
      }
      if (target.startsWith('workflow-') || target.startsWith('custom-')) {
        return this.withLatestUpdate({ ...item, roadmapLaneId: target });
      }
      if (target === 'done') return this.withLatestUpdate({ ...item, status: 'done' as const });
      return this.withLatestUpdate({
        ...item,
        plannedMonth: target,
        roadmapLaneId: '',
      });
    }));
  }

  deleteWorkItem(workItemId: string): void {
    this.workItems.update((items) => items.filter((item) => item.id !== workItemId));
    if (this.selectedWorkItemId() === workItemId) this.closeWorkItem();
  }

  projectById(projectId: string): ProjectSummary {
    return this.projects().find((project) => project.id === projectId) ?? this.projects()[0];
  }

  sprintById(sprintId: string): ProjectSprint | undefined {
    return this.sprints().find((sprint) => sprint.id === sprintId);
  }

  sprintRange(sprint: ProjectSprint): string {
    if (!sprint.startDate || !sprint.endDate) return '未排程';
    return `${this.shortDate(sprint.startDate)}–${this.shortDate(sprint.endDate)}`;
  }

  sprintPhase(sprint: ProjectSprint): SprintPhase {
    if (sprint.kind === 'backlog') return 'backlog';
    const today = toIsoDate(new Date());
    if (today < sprint.startDate) return 'planned';
    if (today > sprint.endDate) return 'closed';
    return 'active';
  }

  sprintPhaseLabel(sprint: ProjectSprint): string {
    const labels: Record<SprintPhase, string> = {
      planned: '未開始',
      active: '進行中',
      closed: '已結束',
      backlog: '未排程',
    };
    return labels[this.sprintPhase(sprint)];
  }

  sprintMeta(sprint: ProjectSprint): string {
    if (sprint.kind === 'backlog') return '未排程';
    return `${this.sprintRange(sprint)} · ${this.sprintPhaseLabel(sprint)}`;
  }

  sprintDaysRemaining(sprint: ProjectSprint): number {
    if (!sprint.endDate) return 0;
    const dayMs = 24 * 60 * 60 * 1000;
    const remaining = Date.parse(sprint.endDate) - Date.parse(toIsoDate(new Date()));
    return Math.max(0, Math.round(remaining / dayMs));
  }

  isOverdue(item: WorkItem): boolean {
    return !!item.dueDate && item.status !== 'done' && item.dueDate < toIsoDate(new Date());
  }

  private withLatestUpdate(item: WorkItem): WorkItem {
    return {
      ...item,
      updatedAt: toLocalDateTime(new Date()),
      updatedBy: this.currentUserName,
    };
  }

  private async loadProjectBoard(projectId: string): Promise<void> {
    if (this.loadedBoardIds.has(projectId)) return;
    const existing = this.boardLoadRequests.get(projectId);
    if (existing) return existing;
    const request = this.fetchProjectBoard(projectId);
    this.boardLoadRequests.set(projectId, request);
    try {
      await request;
    } finally {
      this.boardLoadRequests.delete(projectId);
    }
  }

  private async fetchProjectBoard(projectId: string): Promise<void> {
    try {
      const snapshot = await this.projectNavigationApi.loadProjectBoard(projectId);
      const savedKey = this.applyProjectBoard(snapshot);
      this.rememberSavedBoard(projectId, savedKey);
      this.loadedBoardIds.add(projectId);
    } catch {
      this.showNotification('專案看板暫時無法讀取，請稍後重試。');
    }
  }

  private applyProjectBoard(snapshot: ProjectBoardSnapshot): string {
    const projectId = snapshot.projectId;
    const workItems = snapshot.workItems.map((item) => ({
      ...item,
      assigneeIds: Array.isArray(item.assigneeIds)
        ? item.assigneeIds
        : item.assignees.map((name) => {
            const matches = snapshot.members.filter((member) => member.name === name);
            return matches.length === 1 ? matches[0].id : '';
          }),
    }));
    this.applyingBoardSnapshot = true;
    try {
      this.workflows.update((items) => [
        ...items.filter((item) => item.projectId !== projectId),
        ...snapshot.workflows,
      ]);
      this.workItems.update((items) => [
        ...items.filter((item) => item.projectId !== projectId),
        ...workItems,
      ]);
      this.sprints.update((items) => [
        ...items.filter((item) => item.projectId !== projectId),
        ...snapshot.sprints,
      ]);
      this.waterways.update((items) => [
        ...items.filter((item) => item.projectId !== projectId),
        ...snapshot.waterways,
      ]);
      this.tagTones.update((tones) => ({ ...tones, ...snapshot.tagTones }));
      this.members.splice(0, this.members.length, ...snapshot.members);
      this.currentUserName = snapshot.currentUserName;
      this.currentUserEmployeeNumber = snapshot.currentUserEmployeeNumber;
      this.boardVersions.set(projectId, snapshot.version);
      this.clearBoardConflict(projectId);
      const savedKey = this.boardSnapshotKey(this.boardSaveSnapshot(projectId));
      this.ensureProjectBoardData(projectId, this.projectById(projectId)?.status === 'ARCHIVED');
      return savedKey;
    } finally {
      this.applyingBoardSnapshot = false;
    }
  }

  private boardSaveSnapshot(projectId: string): ProjectBoardSave {
    return {
      projectId,
      version: this.boardVersions.get(projectId) ?? 0,
      workflows: this.workflows().filter((workflow) => workflow.projectId === projectId),
      workItems: this.workItems().filter((item) => item.projectId === projectId),
      sprints: this.sprints().filter((sprint) => sprint.projectId === projectId),
      waterways: this.waterways().filter((waterway) => waterway.projectId === projectId),
      tagTones: this.tagTones(),
    };
  }

  private boardSnapshotKey(snapshot: ProjectBoardSave): string {
    const { version: _version, ...rest } = snapshot;
    return JSON.stringify(rest);
  }

  private scheduleBoardSave(projectId: string): void {
    if (this.projects().find((project) => project.id === projectId)?.status === 'ARCHIVED') return;
    if (this.boardConflicts().has(projectId)) return;
    const current = this.boardSaveTimers.get(projectId);
    if (current) clearTimeout(current);
    this.boardSaveTimers.set(projectId, setTimeout(() => {
      this.boardSaveTimers.delete(projectId);
      const previous = this.boardSaveChains.get(projectId) ?? Promise.resolve();
      const next = previous.catch(() => undefined).then(() => this.saveProjectBoard(projectId));
      this.boardSaveChains.set(projectId, next);
      void next;
    }, 300));
  }

  private async saveProjectBoard(projectId: string): Promise<void> {
    if (this.boardConflicts().has(projectId)) return;
    const snapshot = this.boardSaveSnapshot(projectId);
    const serialized = this.boardSnapshotKey(snapshot);
    if (this.savedBoardSnapshots.get(projectId) === serialized) return;
    const sequence = (this.boardSaveSequences.get(projectId) ?? 0) + 1;
    this.boardSaveSequences.set(projectId, sequence);
    try {
      const saved = await this.projectNavigationApi.saveProjectBoard(projectId, snapshot);
      this.boardVersions.set(projectId, saved.version);
      if (this.boardSaveSequences.get(projectId) === sequence) {
        this.savedBoardSnapshots.set(projectId, serialized);
      }
    } catch (error) {
      if (error instanceof ProjectBoardConflictError) {
        this.raiseBoardConflict(projectId);
        return;
      }
      this.showNotification('看板變更儲存失敗，請重新整理後再試。');
    }
  }

  private rememberSavedBoard(projectId: string, savedKey: string): void {
    this.savedBoardSnapshots.set(projectId, savedKey);
  }

  async reloadCurrentBoard(): Promise<void> {
    const projectId = this.currentProjectId();
    if (!projectId) return;
    const timer = this.boardSaveTimers.get(projectId);
    if (timer) clearTimeout(timer);
    this.boardSaveTimers.delete(projectId);
    await (this.boardSaveChains.get(projectId) ?? Promise.resolve()).catch(() => undefined);
    this.loadedBoardIds.delete(projectId);
    await this.loadProjectBoard(projectId);
  }

  async overwriteCurrentBoard(): Promise<void> {
    const projectId = this.currentProjectId();
    if (!projectId) return;
    const snapshot = this.boardSaveSnapshot(projectId);
    const savedKey = this.boardSnapshotKey(snapshot);
    try {
      const saved = await this.projectNavigationApi.saveProjectBoard(projectId, snapshot, true);
      this.boardVersions.set(projectId, saved.version);
      this.savedBoardSnapshots.set(projectId, savedKey);
      this.clearBoardConflict(projectId);
      this.showNotification('已使用目前版本覆蓋看板。');
    } catch {
      this.showNotification('看板覆蓋失敗，請重新載入後再試。');
    }
  }

  private raiseBoardConflict(projectId: string): void {
    const timer = this.boardSaveTimers.get(projectId);
    if (timer) clearTimeout(timer);
    this.boardSaveTimers.delete(projectId);
    this.boardConflicts.update((conflicts) => new Set(conflicts).add(projectId));
    this.showNotification('看板已被其他人更新，已暫停自動儲存，請重新載入。');
  }

  private clearBoardConflict(projectId: string): void {
    if (!this.boardConflicts().has(projectId)) return;
    this.boardConflicts.update((conflicts) => {
      const next = new Set(conflicts);
      next.delete(projectId);
      return next;
    });
  }

  private async refreshProjectNavigation(): Promise<void> {
    try {
      const navigationProjects = await this.projectNavigationApi.loadProjectNavigation();
      this.replaceProjectNavigation(navigationProjects
        .filter((project): project is typeof project & { status: 'ACTIVE' } => project.status === 'ACTIVE')
        .sort((a, b) => Number(b.isPinned) - Number(a.isPinned)));
    } catch {
      this.projects.set([]);
    }
  }

  private ensureProjectBoardData(projectId: string, archived: boolean): void {
    const projectSprints = this.sprints().filter((sprint) => sprint.projectId === projectId);
    if (projectSprints.length === 0) {
      const sprint: ProjectSprint = {
        id: `${projectId}-s1`,
        projectId,
        name: archived ? '最終 Sprint' : 'Sprint 1',
        kind: 'sprint',
        startDate: '',
        endDate: '',
      };
      this.sprints.update((sprints) => [...sprints, sprint]);
      projectSprints.push(sprint);
    }
    const missingWaterways = projectSprints
      .filter((sprint) => !this.waterways().some((waterway) => waterway.sprintId === sprint.id))
      .map((sprint): ProjectWaterway => ({
        id: `${sprint.id}-general`,
        projectId,
        sprintId: sprint.id,
        name: '一般水道',
      }));
    if (missingWaterways.length > 0) {
      this.waterways.update((waterways) => [...waterways, ...missingWaterways]);
    }
    if (this.currentProjectId() === projectId
      && !projectSprints.some((sprint) => sprint.id === this.currentSprintId())) {
      const fallback = projectSprints.find((sprint) => sprint.kind !== 'backlog') ?? projectSprints[0];
      this.currentSprintId.set(fallback?.id ?? '');
    }
  }

  private shortDate(isoDate: string): string {
    return isoDate.slice(5).replace('-', '/');
  }

  memberAllocationTotal(member: ProjectMember): number {
    return member.allocations.reduce((total, allocation) => total + allocation.percentage, 0);
  }

  memberWorkItems(memberName: string): WorkItem[] {
    return this.workItems().filter((item) =>
      item.assignees.includes(memberName) || item.collaborators.includes(memberName));
  }

  private normalizeAssignees(assignees: readonly string[]): string[] {
    return [...new Set(
      assignees
        .map((name) => name.trim())
        .filter((name) => !!name && name !== '未指派'),
    )];
  }

  private assigneeIdsFor(names: readonly string[]): string[] {
    return names.map((name) => {
      const matches = this.members.filter((member) => member.name === name);
      return matches.length === 1 ? matches[0].id : '';
    });
  }

  private assigneeUpdate(names: readonly string[]): Pick<WorkItem, 'assignees' | 'assigneeIds'> {
    const assignees = this.normalizeAssignees(names);
    return { assignees, assigneeIds: this.assigneeIdsFor(assignees) };
  }

  private assigneeUpdateFromIds(memberIds: readonly string[]): Pick<WorkItem, 'assignees' | 'assigneeIds'> {
    const assignees: string[] = [];
    const assigneeIds: string[] = [];
    for (const id of new Set(memberIds)) {
      const member = this.members.find((candidate) => candidate.id === id);
      if (!member) continue;
      assignees.push(member.name);
      assigneeIds.push(member.id);
    }
    return { assignees, assigneeIds };
  }

  private assigneeFields(
    names: readonly string[],
    memberIds?: readonly string[],
  ): Pick<WorkItem, 'assignees' | 'assigneeIds'> {
    const allResolved = !!memberIds
      && memberIds.length > 0
      && memberIds.every((id) => this.members.some((member) => member.id === id));
    if (allResolved) return this.assigneeUpdateFromIds(memberIds);
    return this.assigneeUpdate(names);
  }

  private moveAssigneeList(
    assignees: readonly string[],
    fromAssignee: string,
    toAssignee: string,
  ): string[] {
    const nextTo = toAssignee.trim();
    if (!nextTo || nextTo === '未指派') {
      return this.normalizeAssignees(
        assignees.filter((name) => name !== fromAssignee),
      );
    }
    const withoutFrom = fromAssignee
      ? assignees.filter((name) => name !== fromAssignee)
      : [...assignees];
    if (withoutFrom.includes(nextTo)) return this.normalizeAssignees(withoutFrom);
    return this.normalizeAssignees([...withoutFrom, nextTo]);
  }

  private nextWorkItemKey(projectCode: string): string {
    const prefix = `${projectCode}-`;
    const highest = this.workItems().reduce((max, item) => {
      if (!item.key.startsWith(prefix)) return max;
      const number = Number(item.key.slice(prefix.length));
      return Number.isFinite(number) ? Math.max(max, number) : max;
    }, 0);
    return `${prefix}${highest + 1}`;
  }

  private uniqueProjectId(code: string): string {
    const base = code.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    let candidate = base;
    let suffix = 2;
    while (this.projects().some((project) => project.id === candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    return candidate;
  }

  private nextWorkItemSequence(projectCode: string): number {
    const prefix = `${projectCode.toUpperCase()}-`;
    const sequences = this.workItems()
      .filter((item) => item.key.startsWith(prefix))
      .map((item) => Number(item.key.slice(prefix.length)))
      .filter(Number.isFinite);
    return Math.max(0, ...sequences) + 1;
  }
}

function createWorkItems(): WorkItem[] {
  return [
    createWorkItem({
      key: 'NOAH-201',
      name: '專案管理UI介面設計',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-product',
      workflowId: '',
      epic: '專案管理',
      status: 'done',
      tags: ['UI問題', 'UI 設計'],
      assignee: 'Admin',
      collaborators: ['Noah'],
      estimateHours: 12,
      actualHours: 11,
      description: '完成專案管理看板的主要介面配置與元件樣式。',
      createdAt: '2026-12-01 09:15',
      updatedAt: minutesAgo(2 * 60),
      updatedBy: 'Admin',
      commentCount: 3,
      subtaskCount: 4,
      attachments: ['看板線框.png', '元件規格.pdf'],
    }),
    createWorkItem({
      key: 'NOAH-202',
      name: '專案管理UI介面設計',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-product',
      workflowId: '',
      epic: '專案管理',
      status: 'doing',
      tags: ['待處理問題', 'UX 規劃'],
      assignee: 'Admin',
      collaborators: ['Mei'],
      estimateHours: 10,
      actualHours: 4,
      description: '整理看板資訊層級與操作流程。',
      createdAt: '2026-12-01 11:30',
      updatedAt: minutesAgo(45),
      updatedBy: 'Mei',
      commentCount: 3,
      subtaskCount: 4,
      attachments: ['流程草圖.png', '互動說明.pdf'],
    }),
    createWorkItem({
      key: 'NOAH-203',
      name: '專案管理UI介面設計',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-product',
      workflowId: '',
      epic: '專案管理',
      status: 'todo',
      tags: ['待處理問題', '互動設計'],
      assignee: 'Admin',
      collaborators: [],
      estimateHours: 8,
      actualHours: 0,
      description: '補齊拖曳、建立工作流與工作單的互動細節。',
      createdAt: '2026-12-01 14:05',
      updatedAt: minutesAgo(2 * 24 * 60),
      updatedBy: 'Noah',
      commentCount: 3,
      subtaskCount: 4,
      attachments: ['互動稿.png', '狀態對照.pdf'],
    }),
    createWorkItem({
      key: 'NOAH-210',
      name: '工作流欄位拖拉體驗',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-product',
      workflowId: 'workflow-noah-ui',
      epic: '專案管理',
      status: 'doing',
      tags: ['UI 設計', '互動設計'],
      assignee: 'Noah',
      collaborators: ['Mei'],
      estimateHours: 8,
      actualHours: 3,
      description: '確認工作流橫向並排與卡片拖曳回饋。',
      createdAt: '2026-12-02 10:20',
      updatedAt: minutesAgo(5 * 60),
      updatedBy: 'Noah',
      commentCount: 2,
      subtaskCount: 3,
      attachments: ['拖拉狀態.png'],
    }),
    createWorkItem({
      key: 'NOAH-211',
      name: '工作單卡片資訊架構',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-product',
      workflowId: 'workflow-noah-ui',
      epic: '專案管理',
      status: 'todo',
      tags: ['UX 規劃'],
      assignee: 'Mei',
      collaborators: ['Noah'],
      estimateHours: 6,
      actualHours: 1,
      description: '定義卡片標題、標籤、預覽與統計欄位。',
      createdAt: '2026-12-02 15:45',
      updatedAt: minutesAgo(3 * 24 * 60),
      updatedBy: 'Mei',
      commentCount: 1,
      subtaskCount: 2,
      attachments: ['卡片規格.pdf'],
    }),
    createWorkItem({
      key: 'NOAH-220',
      name: '拆分狀態與 Tag 資料模型',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-platform',
      workflowId: 'workflow-noah-platform',
      epic: '專案優化',
      status: 'done',
      tags: ['技術債'],
      assignee: 'Kai',
      collaborators: ['Noah'],
      estimateHours: 6,
      actualHours: 7,
      description: '將狀態、標籤與工作分類拆為獨立欄位。',
      createdAt: '2026-11-28 16:10',
      updatedAt: minutesAgo(60 * 24 * 60),
      updatedBy: 'Kai',
      commentCount: 4,
      subtaskCount: 3,
      attachments: ['資料模型.png', '遷移清單.pdf'],
    }),
    createWorkItem({
      key: 'NOAH-221',
      name: '看板 API 契約整理',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-platform',
      workflowId: 'workflow-noah-platform',
      epic: '專案優化',
      status: 'doing',
      tags: ['需討論'],
      assignee: 'Kai',
      collaborators: ['Mei'],
      estimateHours: 10,
      actualHours: 5,
      description: '整理工作流與工作單的讀寫契約。',
      createdAt: '2026-12-01 13:50',
      updatedAt: minutesAgo(8 * 60),
      updatedBy: 'Kai',
      commentCount: 2,
      subtaskCount: 5,
      attachments: ['API 草稿.md'],
    }),
    createWorkItem({
      key: 'NOAH-230',
      name: '完成人力分配警示',
      projectId: 'noah',
      sprintId: 'noah-s9',
      waterwayId: 'noah-s9-product',
      workflowId: 'workflow-noah-ops',
      epic: '前端 UI 調整',
      status: 'todo',
      tags: ['緊急'],
      assignee: 'Mei',
      collaborators: ['Noah'],
      estimateHours: 8,
      actualHours: 0,
      description: '成員跨專案投入超過 100% 時標示警示。',
      createdAt: '2026-12-03 09:05',
      updatedAt: minutesAgo(20),
      updatedBy: 'Mei',
      commentCount: 1,
      subtaskCount: 3,
      attachments: ['警示樣式.png'],
    }),
    createWorkItem({
      key: 'PA-42',
      name: '客服案件列表資訊架構',
      projectId: 'project-a',
      sprintId: 'pa-s4',
      waterwayId: 'pa-s4-service',
      workflowId: 'workflow-pa-service',
      epic: '會員系統',
      status: 'doing',
      tags: ['客戶回報'],
      assignee: 'Noah',
      collaborators: ['Kai'],
      estimateHours: 10,
      actualHours: 4,
      description: '重整客服案件列表的欄位與排序規則。',
      createdAt: '2026-12-01 10:40',
      updatedAt: minutesAgo(12 * 60),
      updatedBy: 'Noah',
      commentCount: 2,
      subtaskCount: 3,
      attachments: ['列表草圖.png'],
    }),
    createWorkItem({
      key: 'PA-48',
      name: '權限矩陣 API 串接',
      projectId: 'project-a',
      sprintId: 'pa-s4',
      waterwayId: 'pa-s4-platform',
      workflowId: 'workflow-pa-platform',
      epic: '系統整合',
      status: 'todo',
      tags: ['需討論'],
      assignee: 'Kai',
      collaborators: ['Noah'],
      estimateHours: 16,
      actualHours: 2,
      description: '串接權限矩陣 API，對應角色與功能權限。',
      createdAt: '2026-12-02 11:15',
      updatedAt: minutesAgo(6 * 24 * 60),
      updatedBy: 'Kai',
      commentCount: 1,
      subtaskCount: 4,
      attachments: ['權限矩陣.xlsx'],
    }),
    createWorkItem({
      key: 'WEB-18',
      name: '首頁主視覺響應式調整',
      projectId: 'website',
      sprintId: 'web-s2',
      waterwayId: 'web-s2-experience',
      workflowId: 'workflow-web-experience',
      epic: '前端 UI 調整',
      status: 'doing',
      tags: ['需討論'],
      assignee: 'Mei',
      collaborators: ['Noah'],
      estimateHours: 8,
      actualHours: 3,
      description: '調整首頁主視覺於各斷點的版面與圖片裁切。',
      createdAt: '2026-12-01 17:25',
      updatedAt: minutesAgo(14 * 24 * 60),
      updatedBy: 'Mei',
      commentCount: 2,
      subtaskCount: 2,
      attachments: ['首頁稿.png'],
    }),
    createWorkItem({
      key: 'WEB-21',
      name: '服務頁內容盤點',
      projectId: 'website',
      sprintId: 'web-s2',
      waterwayId: 'web-s2-content',
      workflowId: 'workflow-web-content',
      epic: '內容重整',
      status: 'todo',
      tags: [],
      assignee: 'Noah',
      collaborators: ['Yu'],
      estimateHours: 6,
      actualHours: 1,
      description: '盤點服務頁現有內容並標記待更新項目。',
      createdAt: '2026-12-02 08:55',
      updatedAt: minutesAgo(90 * 24 * 60),
      updatedBy: 'Yu',
      commentCount: 0,
      subtaskCount: 2,
      attachments: [],
    }),
  ];
}

interface WorkItemSeed {
  key: string;
  name: string;
  projectId: string;
  sprintId: string;
  waterwayId: string;
  workflowId: string;
  epic: string;
  status: WorkStatus;
  tags: string[];
  assignee: string;
  collaborators?: string[];
  estimateHours: number;
  actualHours: number;
  description: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  commentCount: number;
  subtaskCount: number;
  attachments: string[];
}

function createWorkItem(seed: WorkItemSeed): WorkItem {
  const comments = Array.from({ length: seed.commentCount }, (_, index) => ({
    author: index % 2 === 0 ? 'Noah' : 'Mei',
    content: index === 0 ? '流程初稿已整理，待確認例外情境。' : `補充意見 ${index + 1}`,
    time: `今天 ${10 + index}:20`,
  }));
  const subtasks = Array.from({ length: seed.subtaskCount }, (_, index) => ({
    title: ['確認需求與驗收條件', '完成核心流程', '補齊驗證', '整理交付說明', '同步設計稿'][index] ?? `子工作 ${index + 1}`,
    done: seed.status === 'done' || index === 0,
    assignee: index === 0 ? seed.assignee : (seed.collaborators?.[0] ?? ''),
    dueDate: index < 2 ? '2026-12-10' : '',
  }));
  const collaborators = [...new Set(
    (seed.collaborators ?? []).filter((name) => !!name.trim() && name !== '未指派' && name !== seed.assignee),
  )];

  return {
    id: seed.key.toLowerCase(),
    key: seed.key,
    name: seed.name,
    projectId: seed.projectId,
    projectIds: [seed.projectId],
    sprintId: seed.sprintId,
    waterwayId: seed.waterwayId,
    plannedMonth: '2026-12',
    roadmapLaneId: seed.workflowId,
    epic: seed.epic,
    status: seed.status,
    tags: seed.tags,
    assignees: seed.assignee && seed.assignee !== '未指派' ? [seed.assignee] : [],
    assigneeIds: [],
    collaborators,
    dependencies: [],
    description: seed.description,
    subtasks,
    startDate: seed.createdAt.slice(0, 10),
    dueDate: '2026-12-12',
    createdAt: seed.createdAt,
    createdBy: seed.updatedBy,
    updatedAt: seed.updatedAt,
    updatedBy: seed.updatedBy,
    estimateHours: seed.estimateHours,
    actualHours: seed.actualHours,
    comments,
    attachments: seed.attachments,
    history: [
      { author: '系統', content: '建立工作單', time: '12/01 09:00' },
      { author: seed.assignee, content: `狀態更新為「${statusLabel(seed.status)}」`, time: '今天 09:35' },
    ],
  };
}

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toLocalDateTime(date: Date): string {
  const hour = `${date.getHours()}`.padStart(2, '0');
  const minute = `${date.getMinutes()}`.padStart(2, '0');
  return `${toIsoDate(date)} ${hour}:${minute}`;
}

function minutesAgo(minutes: number): string {
  return toLocalDateTime(new Date(Date.now() - minutes * 60_000));
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function statusLabel(status: WorkStatus): string {
  if (status === 'doing') return '進行中';
  if (status === 'done') return '已完成';
  return '待處理';
}

function defaultToneForTag(tag: string): WorkTagTone {
  if (tag.includes('緊急') || tag.includes('待處理')) return 'red';
  if (tag.includes('UI') || tag.includes('互動')) return 'blue';
  if (tag.includes('完成') || tag.includes('已修')) return 'green';
  if (tag.includes('討論') || tag.includes('問題') || tag.includes('回報')) return 'orange';
  return 'indigo';
}
