import {
  WorkItemEditorComponent,
  WorkItemImagePreviews,
  persistAssigneeIds,
  persistWorkItemList,
  type WorkItemEditorRequest,
  type WorkItemListField,
} from "./work-item-editor/work-item-editor.component";
import { newWorkItemDefaults } from "./work-item-editor/work-item-editor-defaults";
import { HttpErrorResponse } from "@angular/common/http";
import { ViewportScroller } from "@angular/common";
import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  ViewChild,
  computed,
  inject,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router } from "@angular/router";
import { createConfirmation, ToastService } from "@dandy1103/common";
import {
  NoahButtonComponent,
  NoahDatePickerComponent,
  NoahDialogComponent,
  NoahIconButtonComponent,
  NoahInputComponent,
  NoahSelectComponent,
  NoahSuggestMenuComponent,
  type NoahSelectOption,
} from "@dandy1103/ui";
import type {
  WorkItem,
  WorkStatus,
  WorkTagTone,
  WorkflowTone,
} from "../../../core/project-workspace.model";
import {
  WORKFLOW_TONES,
  WORKFLOW_TONE_LABELS,
  WORK_TAG_TONES,
  WORK_TAG_TONE_LABELS,
} from "../../../core/project-workspace.model";
import { ProjectWorkspaceStore } from "../../../core/project-workspace.store";

interface WorkflowGroup {
  id: string;
  label: string;
  tone: WorkflowTone;
  editable: boolean;
  completed: boolean;
  items: WorkItem[];
}

type BoardSortMode = "" | "member" | "tag";
@Component({
  selector: "app-project-roadmap",
  standalone: true,
  imports: [
    WorkItemEditorComponent,
    NoahButtonComponent,
    NoahDatePickerComponent,
    NoahDialogComponent,
    NoahIconButtonComponent,
    NoahInputComponent,
    NoahSelectComponent,
    NoahSuggestMenuComponent,
  ],
  providers: [WorkItemImagePreviews],
  templateUrl: "./project-roadmap.component.html",
  host: { class: "u-block" },
})
export class ProjectRoadmapComponent implements AfterViewInit {
  readonly store = inject(ProjectWorkspaceStore);
  readonly readOnly = this.store.currentProjectReadOnly;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly viewportScroller = inject(ViewportScroller);
  private readonly destroyRef = inject(DestroyRef);
  private readonly workItemQueryKey = "workItem";
  private draggedWorkItemId: string | null = null;
  private draggedLaneId: string | null = null;
  private readonly settleTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly completeSettleMs = 480;
  private tagToneMenuTrigger: HTMLElement | null = null;
  private readonly toast = inject(ToastService);
  readonly settlingDoneIds = signal<ReadonlySet<string>>(new Set());
  readonly queryDraft = signal("");
  readonly memberDraft = signal("");
  readonly categoryDraft = signal("");
  readonly query = signal("");
  readonly memberFilter = signal("");
  readonly categoryFilter = signal("");
  readonly boardSort = signal<BoardSortMode>("");
  readonly editorRequest = signal<WorkItemEditorRequest | null>(null);
  readonly workItemTagOptions = (used: readonly string[]) =>
    this.tagOptionsFor(used);
  @ViewChild(WorkItemEditorComponent)
  private workItemEditor?: WorkItemEditorComponent;

  closeWorkItemEditor(): void {
    this.editorRequest.set(null);
    this.writeWorkItemRoute(null);
  }

  readonly laneEditorOpen = signal(false);
  readonly editingLaneId = signal<string | null>(null);
  readonly tagToneMenuOpen = signal(false);
  readonly editingTagName = signal("");
  readonly editingTagTone = signal<WorkTagTone>("indigo");
  readonly subtaskMenuOpen = signal(false);
  readonly subtaskMenuWorkItemId = signal<string | null>(null);
  readonly deleteConfirmation = createConfirmation<{
    title: string;
    message: string;
  }>();
  @ViewChild("tagToneMenu") private tagToneMenuRef?: ElementRef<HTMLElement>;
  @ViewChild("subtaskMenu") private subtaskMenuRef?: ElementRef<HTMLElement>;
  private tagToneMenuAttached = false;
  private subtaskMenuAttached = false;
  private subtaskMenuTrigger: HTMLElement | null = null;
  readonly workflowTones = WORKFLOW_TONES;
  readonly workflowToneLabels = WORKFLOW_TONE_LABELS;
  readonly tagTones = WORK_TAG_TONES;
  readonly tagToneLabels = WORK_TAG_TONE_LABELS;

  private readonly localImageUrls = inject(WorkItemImagePreviews).urls;
  laneName = "";
  laneTone: WorkflowTone = "brand";
  laneSubmitted = false;

  readonly sortOptions: readonly NoahSelectOption[] = [
    { value: "member", label: "依成員" },
    { value: "tag", label: "依標籤" },
  ];
  readonly quickTagPresets: readonly string[] = [
    "UI問題",
    "待處理問題",
    "需討論",
    "緊急",
    "客戶回報",
    "技術債",
  ];

  readonly projectItems = computed(() => {
    const projectId = this.store.currentProjectId();
    return this.store
      .workItems()
      .filter(
        (item) =>
          item.projectId === projectId || item.projectIds.includes(projectId),
      );
  });
  readonly filteredItems = computed(() => {
    const query = this.query().trim().toLocaleLowerCase("zh-Hant");
    const member = this.memberFilter();
    const category = this.categoryFilter();
    return this.projectItems().filter(
      (item) =>
        (!query ||
          `${item.name} ${item.description} ${item.tags.join(" ")}`
            .toLocaleLowerCase("zh-Hant")
            .includes(query)) &&
        (!member ||
          item.assignees.includes(member) ||
          (member === "未指派" && item.assignees.length === 0)) &&
        (!category || item.tags.includes(category) || item.epic === category),
    );
  });
  readonly memberOptions = computed<readonly NoahSelectOption[]>(() =>
    [
      ...new Set([
        "未指派",
        ...this.store.members.map((member) => member.name),
        ...this.projectItems().flatMap((item) => item.assignees),
      ]),
    ].map((name) => ({ value: name, label: name })),
  );
  readonly categoryOptions = computed<readonly NoahSelectOption[]>(() => {
    const values = new Set<string>();
    for (const item of this.projectItems()) {
      if (item.epic) values.add(item.epic);
      for (const tag of item.tags) values.add(tag);
    }
    return [...values]
      .sort((left, right) => left.localeCompare(right, "zh-Hant"))
      .map((value) => ({ value, label: value }));
  });
  readonly projectWorkflows = computed(() =>
    this.store.workflowsForProject(this.store.currentProjectId()),
  );

  readonly groups = computed<WorkflowGroup[]>(() => {
    const mode = this.boardSort();
    const items = this.filteredItems();
    const groups =
      mode === "member"
        ? this.groupsByMember(items)
        : mode === "tag"
          ? this.groupsByTag(items)
          : this.groupsByWorkflow(items);
    const visible = groups.filter((group) => this.isLaneVisible(group.items));
    if (mode === "") return visible;
    const withItems = visible.filter((group) => group.items.length > 0);
    const empty = visible.filter((group) => group.items.length === 0);
    return [
      ...withItems.filter((group) => !group.completed),
      ...withItems.filter((group) => group.completed),
      ...empty,
    ];
  });

  get laneNameError(): string {
    return this.laneSubmitted && !this.laneName.trim() ? "請輸入水道名稱" : "";
  }

  readonly subtaskMenuItems = computed(() => {
    const workItemId = this.subtaskMenuWorkItemId();
    if (!workItemId) return [];
    return (
      this.store.workItems().find((item) => item.id === workItemId)?.subtasks ??
      []
    );
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      for (const timer of this.settleTimers.values()) clearTimeout(timer);
      this.settleTimers.clear();
      this.teardownTagToneMenuListeners();
      this.teardownSubtaskMenuListeners();
      this.detachTagToneMenu();
      this.detachSubtaskMenu();
    });
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const project = this.store.projectBySlug(
          params.get("projectSlug") ?? "",
        );
        if (project) this.store.selectProject(project.id);
      });
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        this.syncEditorFromRoute(params.get(this.workItemQueryKey));
      });
  }

  ngAfterViewInit(): void {
    this.attachTagToneMenu();
    this.attachSubtaskMenu();
  }

  @HostListener("document:keydown.escape")
  closeMenusFromKeyboard(): void {
    if (this.workItemEditor?.cancelFieldEditFromKeyboard()) return;
    if (this.tagToneMenuOpen()) this.closeTagToneMenu();
    if (this.subtaskMenuOpen()) this.closeSubtaskMenu();
  }

  @HostListener("window:resize")
  repositionOpenMenus(): void {
    if (this.tagToneMenuOpen() && this.tagToneMenuTrigger) {
      this.positionTagToneMenu(this.tagToneMenuTrigger);
    }
    if (this.subtaskMenuOpen() && this.subtaskMenuTrigger) {
      this.positionSubtaskMenu(this.subtaskMenuTrigger);
    }
  }

  updateQueryDraft(event: Event): void {
    this.queryDraft.set(this.readInputValue(event));
  }

  applyBoardSearch(event: Event): void {
    event.preventDefault();
    this.query.set(this.queryDraft());
    this.memberFilter.set(this.memberDraft());
    this.categoryFilter.set(this.categoryDraft());
  }

  clearBoardSearch(): void {
    this.queryDraft.set("");
    this.memberDraft.set("");
    this.categoryDraft.set("");
    this.query.set("");
    this.memberFilter.set("");
    this.categoryFilter.set("");
  }

  changeBoardSort(value: string): void {
    this.boardSort.set(value === "member" || value === "tag" ? value : "");
  }

  openNewTask(groupId = "uncategorized"): void {
    if (this.readOnly()) return;
    const projectId = this.store.currentProjectId();
    const defaults = newWorkItemDefaults(
      this.boardSort(),
      groupId,
      this.untaggedGroupId,
    );
    this.editorRequest.set({ kind: "create", projectId, defaults });
    this.writeWorkItemRoute(null);
  }

  openEditor(item: WorkItem): void {
    if (this.readOnly()) return;
    this.editorRequest.set({ kind: "edit", item });
    this.writeWorkItemRoute(item.key);
  }

  openCard(item: WorkItem, event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (
      target.closest(
        "a, button, input, label, textarea, select, noah-suggest-menu, noah-date-picker, noah-icon-button, [data-card-action]",
      )
    ) {
      return;
    }
    this.openEditor(item);
  }

  private saveWorkItemList(
    workItemId: string,
    field: WorkItemListField,
    next: readonly string[],
  ): Promise<boolean> {
    return persistWorkItemList(
      this.store,
      this.toast,
      this.projectItems().find((item) => item.id === workItemId),
      field,
      next,
    );
  }

  attachmentPreviewUrl(name: string): string {
    return (
      this.localImageUrls.get(name) ??
      `https://picsum.photos/seed/${encodeURIComponent(name)}/640/360`
    );
  }

  private isImageAttachment(name: string): boolean {
    return /\.(png|jpe?g|gif|webp|svg)$/i.test(name);
  }

  deleteCard(item: WorkItem): void {
    if (this.readOnly()) return;
    this.deleteConfirmation.open(
      {
        title: `刪除工作單「${item.name}」？`,
        message: "刪除後無法復原。",
      },
      async () => {
        this.store.deleteWorkItem(item.id);
        const request = this.editorRequest();
        if (request?.kind === "edit" && request.item.id === item.id)
          this.closeWorkItemEditor();
      },
    );
  }

  canDragCards(): boolean {
    return !this.readOnly() && !this.boardSort();
  }

  startDragging(event: DragEvent, workItemId: string, groupId: string): void {
    if (!this.canDragCards()) {
      event.preventDefault();
      return;
    }
    this.draggedWorkItemId = workItemId;
    this.draggedLaneId = groupId;
    const transfer = event.dataTransfer;
    if (!transfer) return;
    transfer.setData("text/plain", workItemId);
    transfer.effectAllowed = "move";
    this.setRoundedDragImage(event, transfer);
  }

  endDragging(): void {
    this.draggedWorkItemId = null;
    this.draggedLaneId = null;
  }

  private setRoundedDragImage(event: DragEvent, transfer: DataTransfer): void {
    const card = event.currentTarget;
    if (!(card instanceof HTMLElement)) return;

    const ghost = card.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("draggable");
    const radius = getComputedStyle(card).borderRadius;
    ghost.style.position = "fixed";
    ghost.style.top = "-1000px";
    ghost.style.left = "-1000px";
    ghost.style.width = `${card.offsetWidth}px`;
    ghost.style.borderRadius = radius;
    ghost.style.overflow = "hidden";
    ghost.style.opacity = "0.92";
    ghost.style.pointerEvents = "none";
    document.body.appendChild(ghost);

    const rect = card.getBoundingClientRect();
    transfer.setDragImage(
      ghost,
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    requestAnimationFrame(() => ghost.remove());
  }

  allowDrop(event: DragEvent, groupId?: string): void {
    if (!this.canDragCards() || groupId === "done") return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  }

  enterLane(event: DragEvent, groupId: string): void {
    if (!this.canDragCards() || groupId === "done") return;
    event.preventDefault();
    const workItemId = this.draggedWorkItemId;
    if (!workItemId || this.draggedLaneId === groupId) return;
    this.draggedLaneId = groupId;
  }

  async dropTask(event: DragEvent, groupId: string): Promise<void> {
    if (!this.canDragCards() || groupId === "done") return;
    event.preventDefault();

    const workItemId =
      event.dataTransfer?.getData("text/plain") || this.draggedWorkItemId;
    if (!workItemId) {
      this.endDragging();
      return;
    }

    const isWorkflow =
      groupId === "uncategorized" ||
      this.projectWorkflows().some((workflow) => workflow.id === groupId);
    if (!isWorkflow) {
      this.moveCardToGroup(workItemId, groupId);
      this.endDragging();
      return;
    }

    this.endDragging();
    try {
      await this.store.saveWorkItemWorkflow(workItemId, groupId);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        this.toast.showError(
          error.status === 409
            ? "這張工作單的工作流已變更，請重新載入再試。"
            : "工作單移動失敗，請稍後再試。",
        );
      } else {
        this.toast.showError(
          error instanceof Error ? error.message : "工作單移動失敗。",
        );
      }
    }
  }

  private readonly untaggedGroupId = "__untagged__";

  private groupsByWorkflow(items: readonly WorkItem[]): WorkflowGroup[] {
    const workflows = this.projectWorkflows();
    const doneItems = items.filter((item) => item.status === "done");
    const activeItems = items.filter((item) => item.status !== "done");
    const uncategorized = activeItems.filter(
      (item) =>
        !item.roadmapLaneId ||
        !workflows.some((workflow) => workflow.id === item.roadmapLaneId),
    );
    return [
      {
        id: "uncategorized",
        label: "未分類",
        tone: "neutral",
        editable: false,
        completed: this.isLaneCompleted(uncategorized),
        items: this.laneItemsWithDoneLast(uncategorized),
      },
      ...workflows.map((workflow) => {
        const laneItems = items.filter(
          (item) => item.roadmapLaneId === workflow.id,
        );
        return {
          id: workflow.id,
          label: workflow.name,
          tone: workflow.tone,
          editable: true,
          completed: this.isLaneCompleted(laneItems),
          items: this.laneItemsWithDoneLast(laneItems),
        };
      }),
      {
        id: "done",
        label: "已完成",
        tone: "neutral",
        editable: false,
        completed: true,
        items: this.laneItemsWithDoneLast(doneItems),
      },
    ];
  }

  private groupsByMember(items: readonly WorkItem[]): WorkflowGroup[] {
    const names = [
      ...new Set([
        ...this.store.members.map((member) => member.name),
        ...items.flatMap((item) => item.assignees),
      ]),
    ];
    const ordered = [
      ...names
        .filter((name) => name !== "未指派")
        .sort((left, right) => left.localeCompare(right, "zh-Hant")),
      "未指派",
    ];
    return ordered.map((name, index) => {
      const laneItems = items.filter((item) =>
        name === "未指派"
          ? item.assignees.length === 0
          : item.assignees.includes(name),
      );
      return {
        id: name,
        label: name,
        tone:
          name === "未指派" ? ("neutral" as const) : this.toneForIndex(index),
        editable: false,
        completed: this.isLaneCompleted(laneItems),
        items: this.laneItemsWithDoneLast(laneItems),
      };
    });
  }

  private groupsByTag(items: readonly WorkItem[]): WorkflowGroup[] {
    const tags = [
      ...new Set(
        items
          .map((item) => this.primaryTag(item))
          .filter((tag) => tag !== this.untaggedGroupId),
      ),
    ].sort((left, right) => left.localeCompare(right, "zh-Hant"));
    const untagged = items.filter((item) => item.tags.length === 0);
    return [
      ...tags.map((tag, index) => {
        const laneItems = items.filter((item) => this.primaryTag(item) === tag);
        return {
          id: tag,
          label: tag,
          tone: this.toneForIndex(index),
          editable: false,
          completed: this.isLaneCompleted(laneItems),
          items: this.laneItemsWithDoneLast(laneItems),
        };
      }),
      {
        id: this.untaggedGroupId,
        label: "無標籤",
        tone: "neutral" as const,
        editable: false,
        completed: this.isLaneCompleted(untagged),
        items: this.laneItemsWithDoneLast(untagged),
      },
    ];
  }

  private toneForIndex(index: number): WorkflowTone {
    const tones = this.workflowTones.filter((tone) => tone !== "neutral");
    return tones[index % tones.length] ?? "brand";
  }

  private primaryTag(item: WorkItem): string {
    return item.tags[0] ?? this.untaggedGroupId;
  }

  private moveCardToGroup(workItemId: string, groupId: string): void {
    const mode = this.boardSort();
    if (mode === "member") {
      this.store.moveWorkItemAssignee(
        workItemId,
        this.draggedLaneId || "",
        groupId || "未指派",
      );
      return;
    }
    if (mode === "tag") {
      this.store.moveWorkItemToTag(
        workItemId,
        groupId === this.untaggedGroupId ? "" : groupId,
      );
      return;
    }
    this.store.moveRoadmapWorkItem(workItemId, groupId);
  }

  private groupIdForWorkItem(workItemId: string): string {
    const item = this.store
      .workItems()
      .find((entry) => entry.id === workItemId);
    if (!item) return "uncategorized";
    const mode = this.boardSort();
    if (mode === "member") return item.assignees[0] || "未指派";
    if (mode === "tag") return this.primaryTag(item);
    return item.roadmapLaneId || "uncategorized";
  }

  private laneItemsWithDoneLast(items: readonly WorkItem[]): WorkItem[] {
    const settlingIds = this.settlingDoneIds();
    const active: WorkItem[] = [];
    const done: WorkItem[] = [];
    for (const item of items) {
      if (item.status === "done" && !settlingIds.has(item.id)) done.push(item);
      else active.push(item);
    }
    return [
      ...active.sort((left, right) =>
        left.key.localeCompare(right.key, "zh-Hant"),
      ),
      ...done.sort((left, right) =>
        left.key.localeCompare(right.key, "zh-Hant"),
      ),
    ];
  }

  private hasActiveBoardFilters(): boolean {
    return (
      !!this.query().trim() || !!this.memberFilter() || !!this.categoryFilter()
    );
  }

  private isLaneVisible(items: readonly WorkItem[]): boolean {
    if (items.length === 0) return !this.hasActiveBoardFilters();
    return true;
  }

  private isLaneCompleted(items: readonly WorkItem[]): boolean {
    if (items.length === 0) return false;
    const settlingIds = this.settlingDoneIds();
    return items.every(
      (item) => item.status === "done" && !settlingIds.has(item.id),
    );
  }

  stopCardAction(event: Event): void {
    event.stopPropagation();
  }

  readonly pendingCardAssignees = signal(new Map<string, readonly string[]>());

  async changeCardAssignees(
    workItemId: string,
    memberIds: readonly string[],
  ): Promise<void> {
    if (this.readOnly()) return;

    const next = [...new Set(memberIds.filter(Boolean))];
    this.pendingCardAssignees.update((pending) =>
      new Map(pending).set(workItemId, next),
    );

    try {
      await persistAssigneeIds(this.store, this.toast, workItemId, next);
    } finally {
      this.pendingCardAssignees.update((pending) => {
        if (pending.get(workItemId) !== next) return pending;
        const updated = new Map(pending);
        updated.delete(workItemId);
        return updated;
      });
    }
  }

  assigneePickerOptions(): readonly NoahSelectOption[] {
    return this.store.members.map((member) => ({
      value: member.id,
      label: member.name,
      description: member.email,
    }));
  }

  assigneeLabel(assignees: readonly string[]): string {
    return assignees.length ? assignees.join("、") : "未指派";
  }

  openCreateWorkflow(): void {
    if (this.readOnly()) return;
    this.editingLaneId.set(null);
    this.laneName = "";
    this.laneTone = "brand";
    this.laneSubmitted = false;
    this.laneEditorOpen.set(true);
  }

  openLaneEditor(group: WorkflowGroup): void {
    if (this.readOnly()) return;
    if (!group.editable) return;
    this.editingLaneId.set(group.id);
    this.laneName = group.label;
    this.laneTone = group.tone;
    this.laneSubmitted = false;
    this.laneEditorOpen.set(true);
  }

  closeLaneEditor(): void {
    this.laneEditorOpen.set(false);
    this.laneSubmitted = false;
    this.editingLaneId.set(null);
  }

  updateLaneName(event: Event): void {
    this.laneName = this.readInputValue(event);
  }

  selectLaneTone(tone: WorkflowTone): void {
    this.laneTone = tone;
  }

  submitLane(event: Event): void {
    event.preventDefault();
    if (this.readOnly()) return;
    this.laneSubmitted = true;
    if (this.laneNameError) return;
    const laneId = this.editingLaneId();
    if (laneId) {
      this.store.updateWorkflow(laneId, {
        name: this.laneName,
        tone: this.laneTone,
      });
    } else {
      this.store.createWorkflow(this.store.currentProjectId(), {
        name: this.laneName,
        tone: this.laneTone,
      });
    }
    this.closeLaneEditor();
  }

  deleteLane(group: WorkflowGroup): void {
    if (this.readOnly()) return;
    if (!group.editable) return;
    this.deleteConfirmation.open(
      {
        title: `刪除水道「${group.label}」？`,
        message: "水道內的工作單會移到未分類。",
      },
      async () => {
        this.store.deleteWorkflow(group.id);
        if (this.editingLaneId() === group.id) this.closeLaneEditor();
      },
    );
  }

  laneShellClass(tone: WorkflowTone, completed = false): string {
    const base = `u-flex u-flex-col u-gap-sm u-p-sm u-rounded-lg u-border ${this.laneFaintBgClass(tone)} ${this.laneBorderTopClass(tone)}`;
    return completed ? `${base} u-opacity-60` : base;
  }

  laneProgressCount(items: readonly WorkItem[]): string {
    const total = items.length;
    const remaining = items.filter((item) => item.status !== "done").length;
    return `${remaining}/${total}`;
  }

  laneProgressLabel(items: readonly WorkItem[]): string {
    const total = items.length;
    const remaining = items.filter((item) => item.status !== "done").length;
    return `待完成 ${remaining}，共 ${total} 張工作單`;
  }

  laneDotClass(tone: WorkflowTone): string {
    return `u-size-12 u-rounded-full u-shrink-0 ${this.laneSolidBgClass(tone)}`;
  }

  laneIconClass(tone: WorkflowTone): string {
    if (tone === "info") return "u-text-info";
    if (tone === "success") return "u-text-success";
    if (tone === "warning") return "u-text-warning";
    if (tone === "danger") return "u-text-danger";
    if (tone === "neutral") return "u-text-secondary";
    return "u-text-brand";
  }

  laneHoverTextClass(tone: WorkflowTone): string {
    if (tone === "info") return "u-hover-text-info";
    if (tone === "success") return "u-hover-text-success";
    if (tone === "warning") return "u-hover-text-warning";
    if (tone === "danger") return "u-hover-text-danger";
    if (tone === "neutral") return "u-hover-text-secondary";
    return "u-hover-text-brand";
  }

  activateDueDatePicker(event: Event): void {
    const current = event.currentTarget;
    if (!(current instanceof HTMLElement)) return;
    const target = event.target;
    if (target instanceof Element && target.closest("noah-date-picker")) return;
    const trigger = current.querySelector(".noah-date-picker__inline");
    if (trigger instanceof HTMLElement) trigger.click();
  }

  laneToneSwatchClass(tone: WorkflowTone, selected: boolean): string {
    const border = selected ? "u-border-brand" : "u-border";
    return `u-size-28 u-rounded u-shrink-0 ${border} ${this.laneSolidBgClass(tone)}`;
  }

  private laneBorderTopClass(tone: WorkflowTone): string {
    if (tone === "info") return "u-border-t-info";
    if (tone === "success") return "u-border-t-success";
    if (tone === "warning") return "u-border-t-warning";
    if (tone === "danger") return "u-border-t-danger";
    if (tone === "neutral") return "u-border-t-muted";
    return "u-border-t-brand";
  }

  private laneFaintBgClass(tone: WorkflowTone): string {
    if (tone === "info") return "u-bg-info-faint";
    if (tone === "success") return "u-bg-success-faint";
    if (tone === "warning") return "u-bg-warning-faint";
    if (tone === "danger") return "u-bg-danger-faint";
    if (tone === "neutral") return "u-bg-muted-faint";
    return "u-bg-brand-faint";
  }

  private laneSolidBgClass(tone: WorkflowTone): string {
    if (tone === "info") return "u-bg-info";
    if (tone === "success") return "u-bg-success";
    if (tone === "warning") return "u-bg-warning";
    if (tone === "danger") return "u-bg-danger";
    if (tone === "neutral") return "u-bg-muted";
    return "u-bg-brand";
  }

  async toggleCardDone(
    workItemId: string,
    done: boolean,
    event?: Event,
  ): Promise<void> {
    if (this.readOnly()) return;

    const item = this.store
      .workItems()
      .find((entry) => entry.id === workItemId);
    if (!item) return;

    const checkbox =
      event?.target instanceof HTMLInputElement ? event.target : null;
    if (checkbox) {
      checkbox.checked = item.status === "done";
      checkbox.disabled = true;
    }

    this.clearCompleteSettle(workItemId);
    try {
      await this.store.saveWorkItemField(
        workItemId,
        "status",
        done ? "done" : "todo",
      );
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        this.toast.showError(
          error.status === 409
            ? "這張工作單的狀態已變更，請重新載入再試。"
            : "工作單狀態更新失敗，請稍後再試。",
        );
      } else {
        this.toast.showError(
          error instanceof Error ? error.message : "工作單狀態更新失敗。",
        );
      }
      return;
    } finally {
      if (checkbox?.isConnected) {
        checkbox.checked =
          this.store.workItems().find((entry) => entry.id === workItemId)
            ?.status === "done";
        checkbox.disabled = this.readOnly();
      }
    }
    if (!done) return;
    this.settlingDoneIds.update((ids) => new Set(ids).add(workItemId));
    const timer = setTimeout(() => {
      this.settleTimers.delete(workItemId);
      this.settlingDoneIds.update((ids) => {
        if (!ids.has(workItemId)) return ids;
        const next = new Set(ids);
        next.delete(workItemId);
        return next;
      });
    }, this.completeSettleMs);
    this.settleTimers.set(workItemId, timer);
  }

  private clearCompleteSettle(workItemId: string): void {
    const timer = this.settleTimers.get(workItemId);
    if (timer) {
      clearTimeout(timer);
      this.settleTimers.delete(workItemId);
    }
    this.settlingDoneIds.update((ids) => {
      if (!ids.has(workItemId)) return ids;
      const next = new Set(ids);
      next.delete(workItemId);
      return next;
    });
  }

  changeCardStatus(workItemId: string, status: string): void {
    if (status === "todo" || status === "doing" || status === "done") {
      this.store.updateWorkItemStatus(workItemId, status);
    }
  }

  availableTagOptions(item: WorkItem): readonly NoahSelectOption[] {
    return this.tagOptionsFor(item.tags);
  }

  private readonly pendingCardTags = new Map<string, readonly string[]>();

  addCardTag(workItemId: string, tag: string): void {
    const nextTag = tag.trim();
    if (!nextTag) return;
    void this.changeCardTags(workItemId, (tags) =>
      tags.includes(nextTag) ? tags : [...tags, nextTag],
    );
  }

  removeCardTag(workItemId: string, tag: string): void {
    void this.changeCardTags(workItemId, (tags) =>
      tags.filter((current) => current !== tag),
    );
  }

  private async changeCardTags(
    workItemId: string,
    change: (tags: readonly string[]) => readonly string[],
  ): Promise<void> {
    if (this.readOnly()) return;
    const item = this.projectItems().find((entry) => entry.id === workItemId);
    if (!item) return;
    const previous = this.pendingCardTags.get(workItemId) ?? item.tags ?? [];
    const next = change(previous);
    if (
      previous.length === next.length &&
      previous.every((tag, index) => tag === next[index])
    )
      return;

    this.pendingCardTags.set(workItemId, next);
    try {
      await this.saveWorkItemList(workItemId, "tags", next);
    } finally {
      if (this.pendingCardTags.get(workItemId) === next)
        this.pendingCardTags.delete(workItemId);
    }
  }
  updateSummary(item: WorkItem): string {
    return `${item.updatedBy} · ${this.relativeTimeLabel(item.updatedAt)}`;
  }

  isUpdatedWithinHour(value: string): boolean {
    const date = this.parseLocalDateTime(value);
    if (!date) return false;
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 0) return true;
    return diffMs < 60 * 60_000;
  }

  openTagToneMenu(tag: string, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    const nextTag = tag.trim();
    if (!nextTag) return;
    if (this.tagToneMenuOpen() && this.editingTagName() === nextTag) {
      this.closeTagToneMenu();
      return;
    }
    const trigger = event.currentTarget;
    if (!(trigger instanceof HTMLElement)) return;
    this.closeSubtaskMenu();
    this.tagToneMenuTrigger = trigger;
    this.editingTagName.set(nextTag);
    this.editingTagTone.set(this.store.toneForTag(nextTag));
    this.attachTagToneMenu();
    this.tagToneMenuOpen.set(true);
    this.setTagToneMenuVisible(true);
    this.positionTagToneMenu(trigger);
    this.teardownTagToneMenuListeners();
    document.addEventListener("pointerdown", this.onTagToneMenuOutside, true);
  }

  closeTagToneMenu(): void {
    if (!this.tagToneMenuOpen()) return;
    this.tagToneMenuOpen.set(false);
    this.editingTagName.set("");
    this.editingTagTone.set("indigo");
    this.tagToneMenuTrigger = null;
    this.setTagToneMenuVisible(false);
    this.teardownTagToneMenuListeners();
  }

  chooseTagTone(tone: WorkTagTone): void {
    const tag = this.editingTagName().trim();
    if (tag) this.store.updateTagTone(tag, tone);
    this.closeTagToneMenu();
  }

  tagTone(tag: string): WorkTagTone {
    return this.store.toneForTag(tag);
  }

  private setTagToneMenuVisible(open: boolean): void {
    const panel = this.tagToneMenuRef?.nativeElement;
    if (!panel) return;
    panel.hidden = !open;
    panel.style.display = open ? "inline-flex" : "none";
  }

  private attachTagToneMenu(): void {
    const panel = this.tagToneMenuRef?.nativeElement;
    if (!panel || this.tagToneMenuAttached) return;
    document.body.appendChild(panel);
    this.tagToneMenuAttached = true;
    this.setTagToneMenuVisible(false);
  }

  private detachTagToneMenu(): void {
    const panel = this.tagToneMenuRef?.nativeElement;
    if (panel && this.tagToneMenuAttached) panel.remove();
    this.tagToneMenuAttached = false;
  }

  private positionTagToneMenu(trigger: HTMLElement): void {
    const panel = this.tagToneMenuRef?.nativeElement;
    if (!panel) return;
    panel.style.position = "fixed";
    panel.style.zIndex = "320";
    panel.style.width = "max-content";
    panel.style.top = "0px";
    panel.style.left = "0px";
    const rect = trigger.getBoundingClientRect();
    const menuWidth = panel.offsetWidth || 168;
    const menuHeight = panel.offsetHeight || 44;
    const left = Math.min(
      Math.max(8, rect.left),
      window.innerWidth - menuWidth - 8,
    );
    const openUp =
      window.innerHeight - rect.bottom < menuHeight + 8 &&
      rect.top > menuHeight + 8;
    const top = openUp
      ? Math.max(8, rect.top - menuHeight - 4)
      : Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8);
    panel.style.top = `${top}px`;
    panel.style.left = `${left}px`;
  }

  private readonly onTagToneMenuOutside = (event: PointerEvent): void => {
    if (!this.tagToneMenuOpen()) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (target instanceof Element && target.closest("[data-tag-tone-trigger]"))
      return;
    if (this.tagToneMenuRef?.nativeElement.contains(target)) return;
    this.closeTagToneMenu();
  };

  private teardownTagToneMenuListeners(): void {
    document.removeEventListener(
      "pointerdown",
      this.onTagToneMenuOutside,
      true,
    );
  }

  private tagOptionsFor(
    usedTags: readonly string[],
  ): readonly NoahSelectOption[] {
    const used = new Set(usedTags);
    const pool = new Set<string>([
      ...this.quickTagPresets,
      ...this.categoryOptions().map((option) => option.value),
    ]);
    return [...pool]
      .filter((tag) => !used.has(tag))
      .sort((left, right) => left.localeCompare(right, "zh-Hant"))
      .map((tag) => ({ value: tag, label: tag }));
  }

  previewUrl(item: WorkItem): string | null {
    const image = item.attachments.find((name) => this.isImageAttachment(name));
    if (!image) return null;
    return this.attachmentPreviewUrl(image);
  }

  completedSubtaskCount(item: WorkItem): number {
    return item.subtasks.filter((subtask) => subtask.done).length;
  }

  openSubtaskMenu(item: WorkItem, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.subtaskMenuOpen() && this.subtaskMenuWorkItemId() === item.id) {
      this.closeSubtaskMenu();
      return;
    }
    const trigger = event.currentTarget;
    if (!(trigger instanceof HTMLElement)) return;
    this.closeTagToneMenu();
    this.subtaskMenuTrigger = trigger;
    this.subtaskMenuWorkItemId.set(item.id);
    this.attachSubtaskMenu();
    this.subtaskMenuOpen.set(true);
    this.setSubtaskMenuVisible(true);
    this.positionSubtaskMenu(trigger);
    requestAnimationFrame(() => {
      if (!this.subtaskMenuOpen() || this.subtaskMenuTrigger !== trigger)
        return;
      this.positionSubtaskMenu(trigger);
    });
    this.teardownSubtaskMenuListeners();
    document.addEventListener("pointerdown", this.onSubtaskMenuOutside, true);
  }

  closeSubtaskMenu(): void {
    if (!this.subtaskMenuOpen()) return;
    this.subtaskMenuOpen.set(false);
    this.subtaskMenuWorkItemId.set(null);
    this.subtaskMenuTrigger = null;
    this.setSubtaskMenuVisible(false);
    this.teardownSubtaskMenuListeners();
  }

  toggleSubtaskDone(subtaskIndex: number, event: Event): void {
    const workItemId = this.subtaskMenuWorkItemId();
    if (!workItemId) return;
    const target = event.target;
    const done = target instanceof HTMLInputElement ? target.checked : false;
    this.store.toggleWorkItemSubtask(workItemId, subtaskIndex, done);
  }

  private setSubtaskMenuVisible(open: boolean): void {
    const panel = this.subtaskMenuRef?.nativeElement;
    if (!panel) return;
    panel.hidden = !open;
    panel.style.display = open ? "block" : "none";
  }

  private attachSubtaskMenu(): void {
    const panel = this.subtaskMenuRef?.nativeElement;
    if (!panel || this.subtaskMenuAttached) return;
    document.body.appendChild(panel);
    this.subtaskMenuAttached = true;
    this.setSubtaskMenuVisible(false);
  }

  private detachSubtaskMenu(): void {
    const panel = this.subtaskMenuRef?.nativeElement;
    if (panel && this.subtaskMenuAttached) panel.remove();
    this.subtaskMenuAttached = false;
  }

  private positionSubtaskMenu(trigger: HTMLElement): void {
    const panel = this.subtaskMenuRef?.nativeElement;
    if (!panel) return;
    panel.style.position = "fixed";
    panel.style.zIndex = "320";
    panel.style.width = "max-content";
    panel.style.minWidth = "14rem";
    panel.style.maxWidth = "20rem";
    panel.style.top = "0px";
    panel.style.left = "0px";
    const rect = trigger.getBoundingClientRect();
    const menuWidth = panel.offsetWidth || 192;
    const menuHeight = panel.offsetHeight || 160;
    const left = Math.min(
      Math.max(8, rect.left),
      window.innerWidth - menuWidth - 8,
    );
    const openUp =
      window.innerHeight - rect.bottom < menuHeight + 8 &&
      rect.top > menuHeight + 8;
    const top = openUp
      ? Math.max(8, rect.top - menuHeight - 4)
      : Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8);
    panel.style.top = `${top}px`;
    panel.style.left = `${left}px`;
  }

  private readonly onSubtaskMenuOutside = (event: PointerEvent): void => {
    if (!this.subtaskMenuOpen()) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (
      target instanceof Element &&
      target.closest("[data-subtask-menu-trigger]")
    )
      return;
    if (this.subtaskMenuRef?.nativeElement.contains(target)) return;
    this.closeSubtaskMenu();
  };

  private teardownSubtaskMenuListeners(): void {
    document.removeEventListener(
      "pointerdown",
      this.onSubtaskMenuOutside,
      true,
    );
  }

  createdAtLabel(value: string): string {
    return this.dateOnlyLabel(value);
  }

  dueDateLabel(value: string): string {
    if (!value.trim()) return "未設定";
    return this.dateOnlyLabel(value);
  }

  async changeCardDueDate(workItemId: string, dueDate: string): Promise<void> {
    if (this.readOnly()) return;
    try {
      await this.store.saveWorkItemField(workItemId, "dueDate", dueDate);
    } catch (error) {
      this.toast.showError(
        error instanceof HttpErrorResponse && error.status === 409
          ? "這張工作單的截止日已被更新，請重新載入再試。"
          : error instanceof HttpErrorResponse
            ? "截止日更新失敗，請稍後再試。"
            : error instanceof Error
              ? error.message
              : "截止日更新失敗。",
      );
    }
  }

  private dateOnlyLabel(value: string): string {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return value;
    const [, year, month, day] = match;
    return `${year} / ${month} / ${day}`;
  }

  relativeTimeLabel(value: string): string {
    const date = this.parseLocalDateTime(value);
    if (!date) return value;
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 0) return "剛剛";
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 1) return "剛剛";
    if (minutes < 60) return `${minutes}分鐘前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}小時前`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}天前`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}個月前`;
    return `${Math.floor(months / 12)}年前`;
  }

  private parseLocalDateTime(value: string): Date | null {
    const match = value.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/,
    );
    if (!match) return null;
    const [, year, month, day, hour = "0", minute = "0"] = match;
    return new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
    );
  }

  cardClass(item: WorkItem): string {
    const base =
      "u-grid u-gap-md u-rounded-lg u-p-md u-bg-white u-border u-shadow-sm u-cursor-pointer";
    if (item.status !== "done") return base;
    if (this.settlingDoneIds().has(item.id)) return `${base} u-complete-settle`;
    return `${base} u-opacity-60`;
  }

  titleClass(status: WorkStatus): string {
    const base =
      "u-flex-1 u-min-w-0 u-text-start u-text-md u-font-semibold u-line-clamp-2";
    return status === "done" ? `${base} u-line-through u-text-muted` : base;
  }

  private syncEditorFromRoute(workItemRef: string | null): void {
    const request = this.editorRequest();
    if (!workItemRef) {
      if (request?.kind === "edit") this.editorRequest.set(null);
      return;
    }
    const item = this.findWorkItemByRef(workItemRef);
    if (!item || (request?.kind === "edit" && request.item.id === item.id))
      return;
    this.editorRequest.set({ kind: "edit", item });
  }

  private writeWorkItemRoute(workItemRef: string | null): void {
    const current = this.route.snapshot.queryParamMap.get(
      this.workItemQueryKey,
    );
    if ((workItemRef ?? null) === current) return;
    const scrollPosition = this.viewportScroller.getScrollPosition();
    void this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { [this.workItemQueryKey]: workItemRef },
        queryParamsHandling: "merge",
      })
      .then(() => {
        requestAnimationFrame(() => {
          this.viewportScroller.scrollToPosition(scrollPosition);
        });
      });
  }

  private findWorkItemByRef(workItemRef: string): WorkItem | undefined {
    const normalized = workItemRef.trim().toLocaleLowerCase("zh-Hant");
    return this.store
      .workItems()
      .find(
        (item) =>
          item.id === workItemRef ||
          item.key === workItemRef ||
          item.id.toLocaleLowerCase("zh-Hant") === normalized ||
          item.key.toLocaleLowerCase("zh-Hant") === normalized,
      );
  }

  private readInputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
      ? target.value
      : "";
  }
}
