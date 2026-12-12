import { Subject } from "rxjs";
import { Injectable, computed, effect, inject, signal } from "@angular/core";
import {
  ProjectBoardConflictError,
  ProjectNavigationApiService,
} from "./project-api.service";
import type {
  CreatedProject,
  ProjectPortfolioItem,
} from "./project-portfolio.model";
import type {
  BoardGroupBy,
  CreateProjectDraft,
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
} from "./project-workspace.model";

@Injectable({ providedIn: "root" })
export class ProjectWorkspaceStore {
  private readonly projectNavigationApi = inject(ProjectNavigationApiService);
  private projectNavigationRequest: Promise<void> | null = null;
  private readonly loadedBoardIds = new Set<string>();
  private readonly boardLoadRequests = new Map<string, Promise<void>>();
  private readonly boardSaveTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly boardSaveChains = new Map<string, Promise<void>>();
  private readonly savedBoardSnapshots = new Map<string, string>();
  private readonly boardSaveSequences = new Map<string, number>();
  private readonly boardVersions = new Map<string, number>();
  private applyingBoardSnapshot = false;
  private readonly boardFeedbackEvents = new Subject<
    "load-failed" | "save-failed" | "overwrite-succeeded" | "overwrite-failed"
  >();
  readonly boardFeedback$ = this.boardFeedbackEvents.asObservable();
  readonly projects = signal<ProjectSummary[]>([]);

  readonly sprints = signal<ProjectSprint[]>([]);
  readonly waterways = signal<ProjectWaterway[]>([]);
  readonly workflows = signal<ProjectWorkflow[]>([]);
  readonly members: ProjectMember[] = [];

  currentUserName = "";
  currentUserEmployeeNumber = "";
  readonly currentProjectId = signal("");
  readonly currentSprintId = signal("");
  readonly selectedWorkItemId = signal<string | null>(null);
  readonly notification = signal("");
  readonly workItems = signal<WorkItem[]>([]);
  readonly tagTones = signal<Readonly<Record<string, WorkTagTone>>>({});
  readonly boardConflicts = signal<ReadonlySet<string>>(new Set());

  readonly currentProjectReadOnly = computed(
    () =>
      this.projects().find((project) => project.id === this.currentProjectId())
        ?.status === "ARCHIVED",
  );
  readonly boardConflict = computed(() =>
    this.boardConflicts().has(this.currentProjectId()),
  );
  readonly currentProjectSprints = computed(() =>
    this.sprints().filter(
      (sprint) => sprint.projectId === this.currentProjectId(),
    ),
  );
  readonly currentProjectWaterways = computed(() =>
    this.waterwaysForSprint(this.currentSprintId()),
  );
  readonly selectedWorkItem = computed(() => {
    const selectedId = this.selectedWorkItemId();
    return this.workItems().find((item) => item.id === selectedId) ?? null;
  });
  private notificationTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const projectId = this.currentProjectId();
      const snapshot = projectId ? this.boardSaveSnapshot(projectId) : null;
      if (
        !snapshot ||
        !this.loadedBoardIds.has(projectId) ||
        this.applyingBoardSnapshot
      )
        return;
      if (this.boardConflicts().has(projectId)) return;
      const serialized = this.boardSnapshotKey(snapshot);
      if (this.savedBoardSnapshots.get(projectId) === serialized) return;
      this.scheduleBoardSave(projectId);
    });
  }

  showNotification(message: string): void {
    if (this.notificationTimer) clearTimeout(this.notificationTimer);
    this.notification.set(message);
    this.notificationTimer = setTimeout(() => this.notification.set(""), 4000);
  }

  async loadProjectNavigation(): Promise<void> {
    if (this.projectNavigationRequest) return this.projectNavigationRequest;
    this.projectNavigationRequest = this.refreshProjectNavigation();
    return this.projectNavigationRequest;
  }

  replaceProjectNavigation(
    projects: readonly {
      id: string;
      slug: string;
      name: string;
      isPinned: boolean;
      status: "ACTIVE";
    }[],
  ): void {
    const currentProjects = new Map(
      this.projects().map((project) => [project.id, project]),
    );
    const archivedProjects = this.projects().filter(
      (project) => project.status === "ARCHIVED",
    );
    this.projects.set([
      ...projects.map((project) => {
        const current = currentProjects.get(project.id);
        return {
          ...project,
          code: current?.code ?? project.slug.toUpperCase(),
          description: current?.description ?? "尚無專案說明。",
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
      description: project.description || "尚無專案說明。",
      isPinned: project.isPinned,
      status: project.status,
    };
    this.projects.update((projects) => [
      summary,
      ...projects.filter((item) => item.id !== summary.id),
    ]);
    return summary;
  }

  projectBySlug(projectSlug: string): ProjectSummary | undefined {
    return this.projects().find((project) => project.slug === projectSlug);
  }

  selectProject(projectId: string): void {
    if (projectId !== this.currentProjectId()) {
      this.currentProjectId.set(projectId);
      this.currentSprintId.set(
        this.sprints().find((sprint) => sprint.projectId === projectId)?.id ??
          "",
      );
    }
    void this.loadProjectBoard(projectId);
  }

  registerCreatedProject(
    created: CreatedProject,
    draft: CreateProjectDraft,
  ): ProjectSummary {
    const existing = this.projects().find(
      (project) => project.id === created.id || project.slug === created.slug,
    );
    if (existing) return existing;
    const project: ProjectSummary = {
      id: created.id,
      slug: created.slug,
      name: created.name,
      code: created.slug.toUpperCase(),
      description: draft.description.trim() || "尚無專案說明。",
      isPinned: false,
      status: "ACTIVE",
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
        name: "Sprint 1",
        kind: "sprint",
        startDate: toIsoDate(today),
        endDate: toIsoDate(addDays(today, 13)),
      },
      {
        id: `${projectId}-backlog`,
        projectId,
        name: "Backlog",
        kind: "backlog",
        startDate: "",
        endDate: "",
      },
    ]);
    this.waterways.update((waterways) => [
      ...waterways,
      {
        id: `${firstSprintId}-general`,
        projectId,
        sprintId: firstSprintId,
        name: "一般水道",
      },
      {
        id: `${projectId}-backlog-general`,
        projectId,
        sprintId: `${projectId}-backlog`,
        name: "一般水道",
      },
    ]);
    this.currentProjectId.set(projectId);
    this.currentSprintId.set(firstSprintId);
    void this.loadProjectBoard(projectId);
    return project;
  }

  waterwaysForSprint(sprintId: string): ProjectWaterway[] {
    return this.waterways().filter(
      (waterway) => waterway.sprintId === sprintId,
    );
  }

  workflowsForProject(projectId: string): ProjectWorkflow[] {
    return this.workflows().filter(
      (workflow) => workflow.projectId === projectId,
    );
  }

  createWorkflow(projectId: string, draft: WorkflowDraft): ProjectWorkflow {
    const name = draft.name.trim();
    const base =
      name
        .toLocaleLowerCase("zh-Hant")
        .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
        .replace(/^-|-$/g, "") || "workflow";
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
    this.workflows.update((workflows) =>
      workflows.map((workflow) => {
        if (workflow.id !== workflowId) return workflow;
        return { ...workflow, name, tone: draft.tone };
      }),
    );
  }

  deleteWorkflow(workflowId: string): void {
    if (!this.workflows().some((workflow) => workflow.id === workflowId))
      return;
    this.workflows.update((workflows) =>
      workflows.filter((workflow) => workflow.id !== workflowId),
    );
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.roadmapLaneId !== workflowId) return item;
        return this.withLatestUpdate({ ...item, roadmapLaneId: "" });
      }),
    );
  }

  async openProjectWorkItem(
    projectId: string,
    workItemId: string,
  ): Promise<void> {
    if (projectId !== this.currentProjectId())
      this.currentProjectId.set(projectId);
    await this.loadProjectBoard(projectId);
    this.selectedWorkItemId.set(workItemId);
  }

  closeWorkItem(): void {
    this.selectedWorkItemId.set(null);
  }

  moveWorkItem(
    workItemId: string,
    groupBy: BoardGroupBy,
    targetValue: string,
  ): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        const next =
          groupBy === "waterway"
            ? { ...item, waterwayId: targetValue }
            : groupBy === "status"
              ? { ...item, status: targetValue as WorkStatus }
              : groupBy === "epic"
                ? { ...item, epic: targetValue }
                : {
                    ...item,
                    ...this.assigneeUpdate(
                      targetValue === "未指派" ? [] : [targetValue],
                    ),
                  };
        return this.withLatestUpdate(next);
      }),
    );
  }

  updateWorkItemStatus(workItemId: string, status: string): void {
    this.moveWorkItem(workItemId, "status", status);
  }

  setWorkItemAssigneeIds(
    workItemId: string,
    memberIds: readonly string[],
  ): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        return this.withLatestUpdate({
          ...item,
          ...this.assigneeUpdateFromIds(memberIds),
        });
      }),
    );
  }

  setWorkItemAttachments(
    workItemId: string,
    attachments: readonly string[],
  ): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        return this.withLatestUpdate({
          ...item,
          attachments: [
            ...new Set(attachments.map((name) => name.trim()).filter(Boolean)),
          ],
        });
      }),
    );
  }

  moveWorkItemAssignee(
    workItemId: string,
    fromAssignee: string,
    toAssignee: string,
  ): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        const names = this.moveAssigneeList(
          item.assignees,
          fromAssignee,
          toAssignee,
        );
        return this.withLatestUpdate({
          ...item,
          ...this.assigneeUpdate(names),
        });
      }),
    );
  }

  moveWorkItemToTag(workItemId: string, tag: string): void {
    const nextTag = tag.trim();
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        if (!nextTag) return this.withLatestUpdate({ ...item, tags: [] });
        this.ensureTagTone(nextTag);
        const rest = item.tags.filter((current) => current !== nextTag);
        return this.withLatestUpdate({ ...item, tags: [nextTag, ...rest] });
      }),
    );
  }

  updateWorkItemDueDate(workItemId: string, dueDate: string): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        return this.withLatestUpdate({ ...item, dueDate });
      }),
    );
  }

  toggleWorkItemSubtask(
    workItemId: string,
    subtaskIndex: number,
    done: boolean,
  ): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        if (subtaskIndex < 0 || subtaskIndex >= item.subtasks.length)
          return item;
        const subtasks = item.subtasks.map((subtask, index) =>
          index === subtaskIndex ? { ...subtask, done } : subtask,
        );
        return this.withLatestUpdate({ ...item, subtasks });
      }),
    );
  }

  addWorkItemSubtask(
    workItemId: string,
    title: string,
    assignee = "",
    dueDate = "",
  ): void {
    const nextTitle = title.trim();
    if (!nextTitle) return;
    this.workItems.update((items) =>
      items.map((item) => {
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
      }),
    );
  }

  updateWorkItemSubtask(
    workItemId: string,
    subtaskIndex: number,
    patch: {
      title?: string;
      assignee?: string;
      dueDate?: string;
      done?: boolean;
    },
  ): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        if (subtaskIndex < 0 || subtaskIndex >= item.subtasks.length)
          return item;
        const subtasks = item.subtasks.map((subtask, index) => {
          if (index !== subtaskIndex) return subtask;
          return {
            title:
              patch.title === undefined ? subtask.title : patch.title.trim(),
            done: patch.done === undefined ? subtask.done : patch.done,
            assignee:
              patch.assignee === undefined
                ? subtask.assignee
                : patch.assignee.trim(),
            dueDate:
              patch.dueDate === undefined
                ? subtask.dueDate
                : patch.dueDate.trim(),
          };
        });
        return this.withLatestUpdate({ ...item, subtasks });
      }),
    );
  }

  setWorkItemProjectIds(
    workItemId: string,
    projectIds: readonly string[],
  ): void {
    const normalized = [
      ...new Set(projectIds.map((id) => id.trim()).filter(Boolean)),
    ];
    if (!normalized.length) return;
    this.workItems.update((items) =>
      items.map((item) => {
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
              time: "剛剛",
            },
          ],
        });
      }),
    );
  }

  setWorkItemDependencies(
    workItemId: string,
    dependencyIds: readonly string[],
  ): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        const dependencies = [
          ...new Set(
            dependencyIds
              .map((id) => id.trim())
              .filter((id) => id && id !== workItemId),
          ),
        ];
        return this.withLatestUpdate({ ...item, dependencies });
      }),
    );
  }

  addWorkItemComment(
    workItemId: string,
    content: string,
    mentions: readonly string[] = [],
  ): void {
    const nextContent = content.trim();
    if (!nextContent) return;
    const mentionNames = this.normalizeAssignees(mentions);
    const mentionNote = mentionNames.length
      ? `（提及 ${mentionNames.map((name) => `@${name}`).join(" ")}）`
      : "";
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        return this.withLatestUpdate({
          ...item,
          comments: [
            ...item.comments,
            {
              author: this.currentUserName,
              content: nextContent,
              time: "剛剛",
              mentions: mentionNames,
            },
          ],
          history: [
            ...item.history,
            {
              author: this.currentUserName,
              content: `新增留言${mentionNote}`,
              time: "剛剛",
              mentions: mentionNames,
            },
          ],
        });
      }),
    );
  }

  addWorkItemTag(workItemId: string, tag: string): void {
    const nextTag = tag.trim();
    if (!nextTag) return;
    this.ensureTagTone(nextTag);
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId || item.tags.includes(nextTag)) return item;
        return this.withLatestUpdate({
          ...item,
          tags: [...item.tags, nextTag],
        });
      }),
    );
  }

  removeWorkItemTag(workItemId: string, tag: string): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        return this.withLatestUpdate({
          ...item,
          tags: item.tags.filter((current) => current !== tag),
        });
      }),
    );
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
    this.tagTones.update((tones) => ({
      ...tones,
      [tag]: defaultToneForTag(tag),
    }));
  }

  updateWorkItemSprint(workItemId: string, sprintId: string): void {
    const sprint = this.sprintById(sprintId);
    if (!sprint) return;
    const fallbackWaterwayId = this.waterwaysForSprint(sprintId)[0]?.id ?? "";
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId || item.sprintId === sprintId) return item;
        return this.withLatestUpdate({
          ...item,
          sprintId,
          waterwayId: fallbackWaterwayId || item.waterwayId,
          history: [
            ...item.history,
            {
              author: "系統",
              content: `排程調整為「${sprint.name}」`,
              time: "今天",
            },
          ],
        });
      }),
    );
  }

  updateWorkItemEpic(workItemId: string, epic: string): void {
    this.moveWorkItem(workItemId, "epic", epic);
  }

  updateWorkItemWaterway(workItemId: string, waterwayId: string): void {
    this.moveWorkItem(workItemId, "waterway", waterwayId);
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
      sprintId: this.currentProjectSprints()[0]?.id ?? "",
      waterwayId: this.currentProjectWaterways()[0]?.id ?? "",
      plannedMonth: draft.plannedMonth,
      roadmapLaneId: draft.roadmapLaneId,
      epic: "未分類",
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
      history: [{ author: "系統", content: "工作單建立", time: "剛剛" }],
    };
    this.workItems.update((items) => [...items, item]);
    return item;
  }

  updateRoadmapWorkItem(workItemId: string, draft: RoadmapTaskDraft): void {
    for (const tag of draft.tags) this.ensureTagTone(tag);
    this.workItems.update((items) =>
      items.map((item) => {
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
      }),
    );
  }

  moveRoadmapWorkItem(workItemId: string, target: string): void {
    this.workItems.update((items) =>
      items.map((item) => {
        if (item.id !== workItemId) return item;
        if (target === "uncategorized" || target === "unplanned") {
          return this.withLatestUpdate({ ...item, roadmapLaneId: "" });
        }
        if (target.startsWith("workflow-") || target.startsWith("custom-")) {
          return this.withLatestUpdate({ ...item, roadmapLaneId: target });
        }
        if (target === "done")
          return this.withLatestUpdate({ ...item, status: "done" as const });
        return this.withLatestUpdate({
          ...item,
          plannedMonth: target,
          roadmapLaneId: "",
        });
      }),
    );
  }

  saveWorkItemWorkflow(workItemId: string, target: string): Promise<void> {
    const to = target === "uncategorized" ? "" : target;
    return this.saveWorkItemField(workItemId, "roadmapLaneId", to);
  }

  async saveWorkItemField(
    workItemId: string,
    field:
      | "roadmapLaneId"
      | "status"
      | "name"
      | "description"
      | "assigneeIds"
      | "dueDate"
      | "tags"
      | "collaborators"
      | "projectIds"
      | "dependencies",
    to: string | readonly string[],
  ): Promise<void> {
    const projectId = this.currentProjectId();
    if (!projectId || this.currentProjectReadOnly()) return;

    const previous = this.boardSaveChains.get(projectId) ?? Promise.resolve();
    const request = previous
      .catch(() => undefined)
      .then(async () => {
        if (this.currentProjectId() !== projectId) return;

        const before = this.boardSaveSnapshot(projectId);
        const beforeKey = this.boardSnapshotKey(before);
        const item = before.workItems.find((entry) => entry.id === workItemId);
        if (!item) return;

        const from =
          field === "projectIds"
            ? (item.projectIds ?? [item.projectId])
            : field === "assigneeIds" ||
                field === "tags" ||
                field === "collaborators" ||
                field === "dependencies"
              ? (item[field] ?? [])
              : (item[field] ?? "");
        const unchanged =
          typeof from === "string" || typeof to === "string"
            ? from === to
            : from.length === to.length &&
              from.every((id, index) => id === to[index]);
        if (unchanged) return;

        if (
          this.boardConflicts().has(projectId) ||
          this.savedBoardSnapshots.get(projectId) !== beforeKey
        ) {
          throw new Error("請先處理看板上尚未儲存的變更，再更新工作單。");
        }

        await this.projectNavigationApi.patchWorkItemField(
          projectId,
          workItemId,
          before.version,
          field,
          from,
          to,
        );

        let latest: ProjectBoardSnapshot;
        try {
          latest = await this.projectNavigationApi.loadProjectBoard(projectId);
        } catch {
          throw new Error(
            "工作單已更新，但看板讀取失敗。請在其他變更儲存後重新整理。",
          );
        }

        if (this.currentProjectId() !== projectId) return;
        const current = this.boardSaveSnapshot(projectId);
        if (
          current.version !== before.version ||
          this.boardSnapshotKey(current) !== beforeKey
        ) {
          throw new Error(
            "工作單已更新；為了保留你手上的其他修改，這次沒有重載看板。",
          );
        }

        this.applyProjectBoard(latest);
        this.rememberSavedBoard(
          projectId,
          this.boardSnapshotKey(this.boardSaveSnapshot(projectId)),
        );
      });

    this.boardSaveChains.set(
      projectId,
      request.catch(() => undefined),
    );
    await request;
  }

  deleteWorkItem(workItemId: string): void {
    this.workItems.update((items) =>
      items.filter((item) => item.id !== workItemId),
    );
    if (this.selectedWorkItemId() === workItemId) this.closeWorkItem();
  }

  projectById(projectId: string): ProjectSummary {
    return (
      this.projects().find((project) => project.id === projectId) ??
      this.projects()[0]
    );
  }

  sprintById(sprintId: string): ProjectSprint | undefined {
    return this.sprints().find((sprint) => sprint.id === sprintId);
  }

  sprintRange(sprint: ProjectSprint): string {
    if (!sprint.startDate || !sprint.endDate) return "未排程";
    return `${this.shortDate(sprint.startDate)}–${this.shortDate(sprint.endDate)}`;
  }

  sprintPhase(sprint: ProjectSprint): SprintPhase {
    if (sprint.kind === "backlog") return "backlog";
    const today = toIsoDate(new Date());
    if (today < sprint.startDate) return "planned";
    if (today > sprint.endDate) return "closed";
    return "active";
  }

  sprintPhaseLabel(sprint: ProjectSprint): string {
    const labels: Record<SprintPhase, string> = {
      planned: "未開始",
      active: "進行中",
      closed: "已結束",
      backlog: "未排程",
    };
    return labels[this.sprintPhase(sprint)];
  }

  sprintMeta(sprint: ProjectSprint): string {
    if (sprint.kind === "backlog") return "未排程";
    return `${this.sprintRange(sprint)} · ${this.sprintPhaseLabel(sprint)}`;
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
      const snapshot =
        await this.projectNavigationApi.loadProjectBoard(projectId);
      const savedKey = this.applyProjectBoard(snapshot);
      this.rememberSavedBoard(projectId, savedKey);
      this.loadedBoardIds.add(projectId);
    } catch {
      this.boardFeedbackEvents.next("load-failed");
    }
  }

  private applyProjectBoard(snapshot: ProjectBoardSnapshot): string {
    const projectId = snapshot.projectId;
    const workItems = snapshot.workItems.map((item) => ({
      ...item,
      assigneeIds: Array.isArray(item.assigneeIds)
        ? item.assigneeIds
        : item.assignees.map((name) => {
            const matches = snapshot.members.filter(
              (member) => member.name === name,
            );
            return matches.length === 1 ? matches[0].id : "";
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
      this.ensureProjectBoardData(
        projectId,
        this.projectById(projectId)?.status === "ARCHIVED",
      );
      return savedKey;
    } finally {
      this.applyingBoardSnapshot = false;
    }
  }

  private boardSaveSnapshot(projectId: string): ProjectBoardSave {
    return {
      projectId,
      version: this.boardVersions.get(projectId) ?? 0,
      workflows: this.workflows().filter(
        (workflow) => workflow.projectId === projectId,
      ),
      workItems: this.workItems().filter(
        (item) => item.projectId === projectId,
      ),
      sprints: this.sprints().filter(
        (sprint) => sprint.projectId === projectId,
      ),
      waterways: this.waterways().filter(
        (waterway) => waterway.projectId === projectId,
      ),
      tagTones: this.tagTones(),
    };
  }

  private boardSnapshotKey(snapshot: ProjectBoardSave): string {
    const { version: _version, ...rest } = snapshot;
    return JSON.stringify(rest);
  }

  private scheduleBoardSave(projectId: string): void {
    if (
      this.projects().find((project) => project.id === projectId)?.status ===
      "ARCHIVED"
    )
      return;
    if (this.boardConflicts().has(projectId)) return;
    const current = this.boardSaveTimers.get(projectId);
    if (current) clearTimeout(current);
    this.boardSaveTimers.set(
      projectId,
      setTimeout(() => {
        this.boardSaveTimers.delete(projectId);
        const previous =
          this.boardSaveChains.get(projectId) ?? Promise.resolve();
        const next = previous
          .catch(() => undefined)
          .then(() => this.saveProjectBoard(projectId));
        this.boardSaveChains.set(projectId, next);
        void next;
      }, 300),
    );
  }

  private async saveProjectBoard(projectId: string): Promise<void> {
    if (this.boardConflicts().has(projectId)) return;
    const snapshot = this.boardSaveSnapshot(projectId);
    const serialized = this.boardSnapshotKey(snapshot);
    if (this.savedBoardSnapshots.get(projectId) === serialized) return;
    const sequence = (this.boardSaveSequences.get(projectId) ?? 0) + 1;
    this.boardSaveSequences.set(projectId, sequence);
    try {
      const saved = await this.projectNavigationApi.saveProjectBoard(
        projectId,
        snapshot,
      );
      this.boardVersions.set(projectId, saved.version);
      if (this.boardSaveSequences.get(projectId) === sequence) {
        this.savedBoardSnapshots.set(projectId, serialized);
      }
    } catch (error) {
      if (error instanceof ProjectBoardConflictError) {
        this.raiseBoardConflict(projectId);
        return;
      }
      this.boardFeedbackEvents.next("save-failed");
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
    await (this.boardSaveChains.get(projectId) ?? Promise.resolve()).catch(
      () => undefined,
    );
    this.loadedBoardIds.delete(projectId);
    await this.loadProjectBoard(projectId);
  }

  async overwriteCurrentBoard(): Promise<void> {
    const projectId = this.currentProjectId();
    if (!projectId) return;
    const snapshot = this.boardSaveSnapshot(projectId);
    const savedKey = this.boardSnapshotKey(snapshot);
    try {
      const saved = await this.projectNavigationApi.saveProjectBoard(
        projectId,
        snapshot,
        true,
      );
      this.boardVersions.set(projectId, saved.version);
      this.savedBoardSnapshots.set(projectId, savedKey);
      this.clearBoardConflict(projectId);
      this.boardFeedbackEvents.next("overwrite-succeeded");
    } catch {
      this.boardFeedbackEvents.next("overwrite-failed");
    }
  }

  private raiseBoardConflict(projectId: string): void {
    const timer = this.boardSaveTimers.get(projectId);
    if (timer) clearTimeout(timer);
    this.boardSaveTimers.delete(projectId);
    this.boardConflicts.update((conflicts) =>
      new Set(conflicts).add(projectId),
    );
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
      const navigationProjects =
        await this.projectNavigationApi.loadProjectNavigation();
      this.replaceProjectNavigation(
        navigationProjects
          .filter(
            (project): project is typeof project & { status: "ACTIVE" } =>
              project.status === "ACTIVE",
          )
          .sort((a, b) => Number(b.isPinned) - Number(a.isPinned)),
      );
    } catch {
      this.projects.set([]);
    }
  }

  private ensureProjectBoardData(projectId: string, archived: boolean): void {
    const projectSprints = this.sprints().filter(
      (sprint) => sprint.projectId === projectId,
    );
    if (projectSprints.length === 0) {
      const sprint: ProjectSprint = {
        id: `${projectId}-s1`,
        projectId,
        name: archived ? "最終 Sprint" : "Sprint 1",
        kind: "sprint",
        startDate: "",
        endDate: "",
      };
      this.sprints.update((sprints) => [...sprints, sprint]);
      projectSprints.push(sprint);
    }
    const missingWaterways = projectSprints
      .filter(
        (sprint) =>
          !this.waterways().some((waterway) => waterway.sprintId === sprint.id),
      )
      .map((sprint): ProjectWaterway => ({
        id: `${sprint.id}-general`,
        projectId,
        sprintId: sprint.id,
        name: "一般水道",
      }));
    if (missingWaterways.length > 0) {
      this.waterways.update((waterways) => [...waterways, ...missingWaterways]);
    }
    if (
      this.currentProjectId() === projectId &&
      !projectSprints.some((sprint) => sprint.id === this.currentSprintId())
    ) {
      const fallback =
        projectSprints.find((sprint) => sprint.kind !== "backlog") ??
        projectSprints[0];
      this.currentSprintId.set(fallback?.id ?? "");
    }
  }

  private shortDate(isoDate: string): string {
    return isoDate.slice(5).replace("-", "/");
  }

  private normalizeAssignees(assignees: readonly string[]): string[] {
    return [
      ...new Set(
        assignees
          .map((name) => name.trim())
          .filter((name) => !!name && name !== "未指派"),
      ),
    ];
  }

  private assigneeIdsFor(names: readonly string[]): string[] {
    return names.map((name) => {
      const matches = this.members.filter((member) => member.name === name);
      return matches.length === 1 ? matches[0].id : "";
    });
  }

  private assigneeUpdate(
    names: readonly string[],
  ): Pick<WorkItem, "assignees" | "assigneeIds"> {
    const assignees = this.normalizeAssignees(names);
    return { assignees, assigneeIds: this.assigneeIdsFor(assignees) };
  }

  private assigneeUpdateFromIds(
    memberIds: readonly string[],
  ): Pick<WorkItem, "assignees" | "assigneeIds"> {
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
  ): Pick<WorkItem, "assignees" | "assigneeIds"> {
    const allResolved =
      !!memberIds &&
      memberIds.length > 0 &&
      memberIds.every((id) => this.members.some((member) => member.id === id));
    if (allResolved) return this.assigneeUpdateFromIds(memberIds);
    return this.assigneeUpdate(names);
  }

  private moveAssigneeList(
    assignees: readonly string[],
    fromAssignee: string,
    toAssignee: string,
  ): string[] {
    const nextTo = toAssignee.trim();
    if (!nextTo || nextTo === "未指派") {
      return this.normalizeAssignees(
        assignees.filter((name) => name !== fromAssignee),
      );
    }
    const withoutFrom = fromAssignee
      ? assignees.filter((name) => name !== fromAssignee)
      : [...assignees];
    if (withoutFrom.includes(nextTo))
      return this.normalizeAssignees(withoutFrom);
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

  private nextWorkItemSequence(projectCode: string): number {
    const prefix = `${projectCode.toUpperCase()}-`;
    const sequences = this.workItems()
      .filter((item) => item.key.startsWith(prefix))
      .map((item) => Number(item.key.slice(prefix.length)))
      .filter(Number.isFinite);
    return Math.max(0, ...sequences) + 1;
  }
}

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function toLocalDateTime(date: Date): string {
  const hour = `${date.getHours()}`.padStart(2, "0");
  const minute = `${date.getMinutes()}`.padStart(2, "0");
  return `${toIsoDate(date)} ${hour}:${minute}`;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function defaultToneForTag(tag: string): WorkTagTone {
  if (tag.includes("緊急") || tag.includes("待處理")) return "red";
  if (tag.includes("UI") || tag.includes("互動")) return "blue";
  if (tag.includes("完成") || tag.includes("已修")) return "green";
  if (tag.includes("討論") || tag.includes("問題") || tag.includes("回報"))
    return "orange";
  return "indigo";
}
