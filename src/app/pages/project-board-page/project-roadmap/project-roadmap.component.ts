import { HttpErrorResponse } from '@angular/common/http';
import { ViewportScroller } from '@angular/common';
import { AfterViewInit, Component, DestroyRef, ElementRef, HostListener, ViewChild, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { createConfirmation, ToastService } from '@dandy1103/common';
import {
  NoahButtonComponent,
  NoahDatePickerComponent,
  NoahDialogComponent,
  NoahFileUploadComponent,
  NoahIconButtonComponent,
  NoahInputComponent,
  NoahReadonlyFieldComponent,
  NoahSelectComponent,
  NoahSuggestMenuComponent,
  type NoahFileUploadItem,
  type NoahSelectOption,
} from '@dandy1103/ui';
import type {
  RoadmapTaskDraft,
  WorkItem,
  WorkStatus,
  WorkSubtask,
  WorkTagTone,
  WorkflowTone,
} from '../../../core/project-workspace.model';
import { WORKFLOW_TONES, WORKFLOW_TONE_LABELS, WORK_TAG_TONES, WORK_TAG_TONE_LABELS } from '../../../core/project-workspace.model';
import { ProjectWorkspaceStore } from '../../../core/project-workspace.store';

interface WorkflowGroup {
  id: string;
  label: string;
  tone: WorkflowTone;
  editable: boolean;
  completed: boolean;
  items: WorkItem[];
}

interface CommentSegment {
  text: string;
  mention: boolean;
}

type BoardSortMode = '' | 'member' | 'tag';
type EditorField =
  | 'name'
  | 'description'
  | 'placement'
  | 'status'
  | 'assignees'
  | 'collaborators'
  | 'startDate'
  | 'dueDate'
  | 'tags'
  | 'projects'
  | 'dependencies';

@Component({
  selector: 'app-project-roadmap',
  standalone: true,
  imports: [
    NoahButtonComponent,
    NoahDatePickerComponent,
    NoahDialogComponent,
    NoahFileUploadComponent,
    NoahIconButtonComponent,
    NoahInputComponent,
    NoahReadonlyFieldComponent,
    NoahSelectComponent,
    NoahSuggestMenuComponent,
  ],
  templateUrl: './project-roadmap.component.html',
  host: { class: 'u-block' },
})
export class ProjectRoadmapComponent implements AfterViewInit {
  readonly store = inject(ProjectWorkspaceStore);
  readonly readOnly = this.store.currentProjectReadOnly;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly viewportScroller = inject(ViewportScroller);
  private readonly destroyRef = inject(DestroyRef);
  private readonly workItemQueryKey = 'workItem';
  private draggedWorkItemId: string | null = null;
  private draggedLaneId: string | null = null;
  private readonly settleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly completeSettleMs = 480;
  private tagToneMenuTrigger: HTMLElement | null = null;
  private readonly toast = inject(ToastService);
  readonly settlingDoneIds = signal<ReadonlySet<string>>(new Set());
  readonly queryDraft = signal('');
  readonly memberDraft = signal('');
  readonly categoryDraft = signal('');
  readonly query = signal('');
  readonly memberFilter = signal('');
  readonly categoryFilter = signal('');
  readonly boardSort = signal<BoardSortMode>('');
  readonly editorOpen = signal(false);
  readonly imageUploadOpen = signal(false);
  readonly imageUploadDraft = signal<readonly NoahFileUploadItem[]>([]);
  readonly editingField = signal<EditorField | null>(null);
  readonly editingId = signal<string | null>(null);
  readonly editorFeedTab = signal<'comments' | 'activity'>('comments');
  readonly commentDraft = signal('');
  readonly subtaskDraftOpen = signal(false);
  readonly subtaskDraft = signal('');
  readonly subtaskAssigneeDraft = signal('');
  readonly subtaskDueDateDraft = signal('');
  readonly editingSubtaskIndex = signal<number | null>(null);
  readonly editingSubtaskTitle = signal('');
  readonly editingSubtaskAssignee = signal('');
  readonly editingSubtaskDueDate = signal('');
  readonly laneEditorOpen = signal(false);
  readonly editingLaneId = signal<string | null>(null);
  readonly tagToneMenuOpen = signal(false);
  readonly editingTagName = signal('');
  readonly editingTagTone = signal<WorkTagTone>('indigo');
  readonly subtaskMenuOpen = signal(false);
  readonly subtaskMenuWorkItemId = signal<string | null>(null);
  readonly deleteConfirmation = createConfirmation<{ title: string; message: string }>();
  @ViewChild('tagToneMenu') private tagToneMenuRef?: ElementRef<HTMLElement>;
  @ViewChild('subtaskMenu') private subtaskMenuRef?: ElementRef<HTMLElement>;
  private tagToneMenuAttached = false;
  private subtaskMenuAttached = false;
  private subtaskMenuTrigger: HTMLElement | null = null;
  readonly workflowTones = WORKFLOW_TONES;
  readonly workflowToneLabels = WORKFLOW_TONE_LABELS;
  readonly tagTones = WORK_TAG_TONES;
  readonly tagToneLabels = WORK_TAG_TONE_LABELS;

  name = '';
  description = '';
  plannedMonth = '';
  roadmapLaneId = '';
  status: WorkStatus = 'todo';
  assignees: string[] = [];
  assigneeIds: string[] = [];
  collaborators: string[] = [];
  startDate = '';
  dueDate = '';
  tags: string[] = [];
  projectIds: string[] = [];
  dependencies: string[] = [];
  editorCreatedBy = '';
  editorCreatedAt = '';
  editorKey = '';
  editorAttachments: string[] = [];
  submitted = false;
  private readonly localImageUrls = new Map<string, string>();
  laneName = '';
  laneTone: WorkflowTone = 'brand';
  laneSubmitted = false;

  readonly statusOptions: readonly NoahSelectOption[] = [
    { value: 'todo', label: '待處理' },
    { value: 'doing', label: '進行中' },
    { value: 'done', label: '已完成' },
  ];
  readonly sortOptions: readonly NoahSelectOption[] = [
    { value: 'member', label: '依成員' },
    { value: 'tag', label: '依標籤' },
  ];
  readonly quickTagPresets: readonly string[] = [
    'UI問題',
    '待處理問題',
    '需討論',
    '緊急',
    '客戶回報',
    '技術債',
  ];

  readonly projectItems = computed(() => {
    const projectId = this.store.currentProjectId();
    return this.store.workItems().filter((item) =>
      item.projectId === projectId || item.projectIds.includes(projectId));
  });
  readonly filteredItems = computed(() => {
    const query = this.query().trim().toLocaleLowerCase('zh-Hant');
    const member = this.memberFilter();
    const category = this.categoryFilter();
    return this.projectItems().filter((item) =>
      (!query || `${item.name} ${item.description} ${item.tags.join(' ')}`.toLocaleLowerCase('zh-Hant').includes(query))
      && (!member || item.assignees.includes(member) || (member === '未指派' && item.assignees.length === 0))
      && (!category || item.tags.includes(category) || item.epic === category));
  });
  readonly memberOptions = computed<readonly NoahSelectOption[]>(() => [...new Set([
    '未指派',
    ...this.store.members.map((member) => member.name),
    ...this.projectItems().flatMap((item) => item.assignees),
  ])].map((name) => ({ value: name, label: name })));
  readonly categoryOptions = computed<readonly NoahSelectOption[]>(() => {
    const values = new Set<string>();
    for (const item of this.projectItems()) {
      if (item.epic) values.add(item.epic);
      for (const tag of item.tags) values.add(tag);
    }
    return [...values].sort((left, right) => left.localeCompare(right, 'zh-Hant'))
      .map((value) => ({ value, label: value }));
  });
  readonly projectWorkflows = computed(() => this.store.workflowsForProject(this.store.currentProjectId()));
  readonly placementOptions = computed<readonly NoahSelectOption[]>(() => [
    { value: 'uncategorized', label: '未分類' },
    ...this.projectWorkflows().map((workflow) => ({ value: workflow.id, label: workflow.name })),
  ]);
  readonly groups = computed<WorkflowGroup[]>(() => {
    const mode = this.boardSort();
    const items = this.filteredItems();
    const groups = mode === 'member'
      ? this.groupsByMember(items)
      : mode === 'tag'
        ? this.groupsByTag(items)
        : this.groupsByWorkflow(items);
    const visible = groups.filter((group) => this.isLaneVisible(group.items));
    if (mode === '') return visible;
    const withItems = visible.filter((group) => group.items.length > 0);
    const empty = visible.filter((group) => group.items.length === 0);
    return [
      ...withItems.filter((group) => !group.completed),
      ...withItems.filter((group) => group.completed),
      ...empty,
    ];
  });
  get nameError(): string {
    return this.submitted && !this.name.trim() ? '請輸入工作單名稱' : '';
  }

  get laneNameError(): string {
    return this.laneSubmitted && !this.laneName.trim() ? '請輸入水道名稱' : '';
  }

  get placementValue(): string {
    return this.roadmapLaneId || 'uncategorized';
  }

  readonly subtaskMenuItems = computed(() => {
    const workItemId = this.subtaskMenuWorkItemId();
    if (!workItemId) return [];
    return this.store.workItems().find((item) => item.id === workItemId)?.subtasks ?? [];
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
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const project = this.store.projectBySlug(params.get('projectSlug') ?? '');
      if (project) this.store.selectProject(project.id);
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.syncEditorFromRoute(params.get(this.workItemQueryKey));
    });
  }

  ngAfterViewInit(): void {
    this.attachTagToneMenu();
    this.attachSubtaskMenu();
  }

  @HostListener('document:keydown.escape')
  closeMenusFromKeyboard(): void {
    if (this.editingField()) {
      this.cancelFieldEdit();
      return;
    }
    if (this.tagToneMenuOpen()) this.closeTagToneMenu();
    if (this.subtaskMenuOpen()) this.closeSubtaskMenu();
  }

  @HostListener('document:paste', ['$event'])
  pasteIntoImageUploadDialog(event: ClipboardEvent): void {
    if (!this.imageUploadOpen()) return;
    const files = this.filesFromClipboard(event);
    if (!files.length) return;
    event.preventDefault();
    this.stageImageUploadFiles(files);
  }

  @HostListener('document:keydown.enter', ['$event'])
  commitImageUploadFromKeyboard(event: Event): void {
    if (!this.imageUploadOpen() || !this.imageUploadDraft().length) return;
    event.preventDefault();
    this.commitImageUploadDialog();
  }

  @HostListener('window:resize')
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
    this.queryDraft.set('');
    this.memberDraft.set('');
    this.categoryDraft.set('');
    this.query.set('');
    this.memberFilter.set('');
    this.categoryFilter.set('');
  }

  changeBoardSort(value: string): void {
    this.boardSort.set(value === 'member' || value === 'tag' ? value : '');
  }

  openNewTask(groupId = 'uncategorized'): void {
    if (this.readOnly()) return;
    this.editingId.set(null);
    this.name = '';
    this.description = '';
    this.plannedMonth = '';
    this.status = 'todo';
    this.startDate = '';
    this.dueDate = '';
    this.collaborators = [];
    this.projectIds = [this.store.currentProjectId()];
    this.dependencies = [];
    this.editorCreatedBy = '';
    this.editorCreatedAt = '';
    this.editorKey = '';
    this.editorAttachments = [];
    this.submitted = false;
    const mode = this.boardSort();
    if (mode === 'member') {
      this.roadmapLaneId = '';
      this.setLocalAssignees(!groupId || groupId === '未指派' ? [] : [groupId]);
      this.tags = [];
    } else if (mode === 'tag') {
      this.roadmapLaneId = '';
      this.setLocalAssignees([]);
      this.tags = groupId === this.untaggedGroupId ? [] : [groupId];
    } else {
      this.roadmapLaneId = groupId === 'uncategorized' ? '' : groupId;
      this.setLocalAssignees([]);
      this.tags = [];
    }
    this.editingField.set(null);
    this.resetEditorSideState();
    this.editorOpen.set(true);
    this.writeWorkItemRoute(null);
  }

  openEditor(item: WorkItem): void {
    if (this.readOnly()) return;
    this.fillEditorFromItem(item);
    this.editingField.set(null);
    this.resetEditorSideState();
    this.editorOpen.set(true);
    this.writeWorkItemRoute(item.key);
  }

  openCard(item: WorkItem, event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest(
      'a, button, input, label, textarea, select, noah-suggest-menu, noah-date-picker, noah-icon-button, [data-card-action]',
    )) {
      return;
    }
    this.openEditor(item);
  }

  beginFieldEdit(field: EditorField, event?: Event): void {
    event?.stopPropagation();
    if (!this.editingId()) return;
    this.submitted = false;
    this.editingField.set(field);
  }

  cancelFieldEdit(): void {
    const editingId = this.editingId();
    if (editingId) {
      const item = this.projectItems().find((entry) => entry.id === editingId);
      if (item) this.fillEditorFromItem(item);
    }
    this.submitted = false;
    this.editingField.set(null);
  }

  commitFieldEdit(): void {
    const editingId = this.editingId();
    if (!editingId) return;
    if (this.editingField() === 'name' && !this.name.trim()) {
      this.submitted = true;
      return;
    }
    const field = this.editingField();
    if (field === 'name') {
      void this.saveWorkItemName(editingId, this.name.trim());
      return;
    }
    if (field === 'description') {
      void this.saveWorkItemDescription(editingId, this.description);
      return;
    }
    this.store.updateRoadmapWorkItem(editingId, this.taskDraft());
    if (field === 'projects') this.store.setWorkItemProjectIds(editingId, this.projectIds);
    if (field === 'dependencies') this.store.setWorkItemDependencies(editingId, this.dependencies);
    const updated = this.projectItems().find((entry) => entry.id === editingId);
    if (updated) this.fillEditorFromItem(updated);
    this.submitted = false;
    this.editingField.set(null);
  }

  private readonly savingWorkItemDescriptions = new Set<string>();

  private async saveWorkItemDescription(workItemId: string, description: string): Promise<void> {
    if (this.savingWorkItemDescriptions.has(workItemId)) return;
    this.savingWorkItemDescriptions.add(workItemId);
    try {
      await this.store.saveWorkItemField(workItemId, 'description', description);
      if (
        this.editingId() !== workItemId ||
        this.editingField() !== 'description' ||
        this.description !== description
      ) return;

      const updated = this.projectItems().find((item) => item.id === workItemId);
      if (updated) this.fillEditorFromItem(updated);
      this.submitted = false;
      this.editingField.set(null);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        this.toast.showError(error.status === 409
          ? '這張工作單的說明已被更新，請重新載入再試。'
          : '說明更新失敗，請稍後再試。');
      } else {
        this.toast.showError(error instanceof Error ? error.message : '說明更新失敗。');
      }
    } finally {
      this.savingWorkItemDescriptions.delete(workItemId);
    }
  }

  private readonly savingWorkItemNames = new Set<string>();

  private async saveWorkItemName(workItemId: string, name: string): Promise<void> {
    if (this.savingWorkItemNames.has(workItemId)) return;
    this.savingWorkItemNames.add(workItemId);

    try {
      await this.store.saveWorkItemField(workItemId, 'name', name);

      if (this.editingId() !== workItemId ||
          this.editingField() !== 'name' || this.name.trim() !== name) return;

      const updated = this.projectItems().find((item) => item.id === workItemId);
      if (updated) this.fillEditorFromItem(updated);
      this.submitted = false;
      this.editingField.set(null);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        this.toast.showError(error.status === 409
          ? '這張工作單的名稱已被更新，請重新載入再試。'
          : '名稱更新失敗，請稍後再試。');
      } else {
        this.toast.showError(error instanceof Error ? error.message : '名稱更新失敗。');
      }
    } finally {
      this.savingWorkItemNames.delete(workItemId);
    }
  }

  private latestSelectSave: symbol | null = null;

  private async saveWorkItemSelectField(
    workItemId: string,
    field: 'dueDate' | 'status' | 'placement',
    value: string,
  ): Promise<void> {
    const request = Symbol();
    this.latestSelectSave = request;
    const label = field === 'dueDate' ? '截止日' : field === 'status' ? '狀態' : '工作流';

    try {
      if (field === 'placement') {
        await this.store.saveWorkItemWorkflow(workItemId, value);
      } else {
        await this.store.saveWorkItemField(workItemId, field, value);
      }
      if (this.latestSelectSave !== request || this.editingId() !== workItemId ||
          this.editingField() !== field) return;

      const updated = this.projectItems().find((item) => item.id === workItemId);
      if (updated) this.fillEditorFromItem(updated);
      this.submitted = false;
      this.editingField.set(null);
    } catch (error) {
      if (this.latestSelectSave !== request) return;
      this.toast.showError(error instanceof HttpErrorResponse && error.status === 409
        ? `這張工作單的${label}已被更新，請重新載入再試。`
        : error instanceof HttpErrorResponse
          ? `${label}更新失敗，請稍後再試。`
          : error instanceof Error ? error.message : `${label}更新失敗。`);
    }
  }

  commitSelectField(field: EditorField, value: string): void {
    if (field === 'dueDate' || field === 'status' || field === 'placement') {
      const editingId = this.editingId();
      if (!editingId || this.readOnly()) return;
      if (field === 'status' && value !== 'todo' && value !== 'doing' && value !== 'done') return;
      void this.saveWorkItemSelectField(editingId, field, value);
      return;
    }
    if (field === 'startDate') this.startDate = value;
    this.commitFieldEdit();
  }

  async updateAssigneesField(memberIds: readonly string[]): Promise<void> {
    const editingId = this.editingId();
    if (!editingId || this.readOnly()) return;

    const next = [...new Set(memberIds.filter(Boolean))];
    this.assigneeIds = next;
    this.assignees = this.assigneeNamesFor(next);

    await this.changeCardAssignees(editingId, next);

    if (this.editingId() !== editingId || this.assigneeIds !== next) return;
    const saved = this.projectItems().find((item) => item.id === editingId);
    if (!saved) return;
    this.assigneeIds = [...saved.assigneeIds];
    this.assignees = [...saved.assignees];
  }

  updateCreateAssignees(memberIds: readonly string[]): void {
    this.assignees = this.assigneeNamesFor(memberIds);
    this.assigneeIds = [...memberIds];
  }

  private async saveWorkItemList(
    workItemId: string,
    field: 'tags' | 'collaborators' | 'projectIds' | 'dependencies',
    next: readonly string[],
  ): Promise<boolean> {
    const item = this.projectItems().find((entry) => entry.id === workItemId);
    if (!item || this.readOnly()) return false;
    if (item.projectId !== this.store.currentProjectId()) {
      this.toast.showError('請從工作單原本所屬的專案編輯。');
      return false;
    }

    const labels = { tags: '標籤', collaborators: '協作者', projectIds: '關聯專案', dependencies: '相關工作單' };
    const label = labels[field];
    try {
      await this.store.saveWorkItemField(workItemId, field, next);
      return true;
    } catch (error) {
      this.toast.showError(error instanceof HttpErrorResponse && error.status === 409
        ? `這張工作單的${label}已被更新，請重新載入再試。`
        : error instanceof HttpErrorResponse
          ? error.error?.message || `${label}更新失敗，請稍後再試。`
          : error instanceof Error ? error.message : `${label}更新失敗。`);
      return false;
    }
  }

  private async saveEditedWorkItemList(
    editorField: 'tags' | 'collaborators' | 'projects' | 'dependencies',
    field: 'tags' | 'collaborators' | 'projectIds' | 'dependencies',
    next: string[],
  ): Promise<void> {
    const editingId = this.editingId();
    if (!editingId || this.readOnly() || this.editingField() !== editorField) return;
    this[field] = next;
    const ok = await this.saveWorkItemList(editingId, field, next);

    if (this.editingId() !== editingId || this.editingField() !== editorField || this[field] !== next) return;
    const saved = this.projectItems().find((item) => item.id === editingId);
    if (saved) this[field] = [...(saved[field] ?? (field === 'projectIds' ? [saved.projectId] : []))];
    if (ok && field !== 'tags') {
      this.submitted = false;
      this.editingField.set(null);
    }
  }

  updateCollaboratorsField(values: readonly string[]): void {
    const next = [...new Set(values.map((name) => name.trim()).filter((name) => name && name !== '未指派'))];
    void this.saveEditedWorkItemList('collaborators', 'collaborators', next);
  }

  updateProjectsField(values: readonly string[]): void {
    const item = this.projectItems().find((entry) => entry.id === this.editingId());
    if (!item) return;
    const next = [...new Set(values.map((id) => id.trim()).filter(Boolean))];
    if (!next.includes(item.projectId)) next.unshift(item.projectId);
    void this.saveEditedWorkItemList('projects', 'projectIds', next);
  }

  updateDependenciesField(values: readonly string[]): void {
    const editingId = this.editingId();
    const next = [...new Set(values.map((id) => id.trim()).filter((id) => id && id !== editingId))];
    void this.saveEditedWorkItemList('dependencies', 'dependencies', next);
  }

  closeEditor(): void {
    if (this.imageUploadOpen()) {
      this.closeImageUploadDialog();
      return;
    }
    this.imageUploadOpen.set(false);
    this.editorOpen.set(false);
    this.editingField.set(null);
    this.resetEditorSideState();
    this.submitted = false;
    this.writeWorkItemRoute(null);
  }

  openImageUploadDialog(): void {
    this.discardImageUploadDraft();
    this.imageUploadOpen.set(true);
  }

  closeImageUploadDialog(): void {
    this.discardImageUploadDraft();
    this.imageUploadOpen.set(false);
  }

  stageImageUploadFiles(files: File[]): void {
    const file = files.find((entry) => entry.type.startsWith('image/'));
    if (!file) return;
    this.discardImageUploadDraft();
    const name = this.uniqueAttachmentName(
      this.pasteImageName(file),
      this.editorAttachments,
    );
    const url = URL.createObjectURL(file);
    this.localImageUrls.set(name, url);
    this.imageUploadDraft.set([{ name }]);
  }

  removeStagedImageUpload(index: number): void {
    const draft = [...this.imageUploadDraft()];
    const item = draft[index];
    if (!item) return;
    draft.splice(index, 1);
    this.imageUploadDraft.set(draft);
    if (this.editorAttachments.includes(item.name)) return;
    const url = this.localImageUrls.get(item.name);
    if (url) {
      URL.revokeObjectURL(url);
      this.localImageUrls.delete(item.name);
    }
  }

  commitImageUploadDialog(): void {
    const draftNames = this.imageUploadDraft().map((item) => item.name);
    if (draftNames.length) {
      this.editorAttachments = [...this.editorAttachments, ...draftNames];
      this.persistEditorAttachments();
    }
    this.imageUploadDraft.set([]);
    this.imageUploadOpen.set(false);
  }

  private discardImageUploadDraft(): void {
    for (const item of this.imageUploadDraft()) {
      if (this.editorAttachments.includes(item.name)) continue;
      const url = this.localImageUrls.get(item.name);
      if (url) {
        URL.revokeObjectURL(url);
        this.localImageUrls.delete(item.name);
      }
    }
    this.imageUploadDraft.set([]);
  }

  submitTask(event: Event): void {
    event.preventDefault();
    this.submitted = true;
    if (this.nameError) return;
    const created = this.store.createRoadmapWorkItem(this.store.currentProjectId(), this.taskDraft());
    if (this.editorAttachments.length) {
      this.store.setWorkItemAttachments(created.id, this.editorAttachments);
    }
    this.closeEditor();
  }

  editorTitle(): string {
    if (!this.editingId()) return '新增工作單';
    return this.editorKey || '工作單';
  }

  editorEyebrow(): string {
    return '工作看板';
  }

  editorCloseLabel(): string {
    if (!this.editingId()) return '關閉新增工作單視窗';
    return '關閉工作單';
  }

  editorAriaLabel(): string {
    if (!this.editingId()) return '';
    return this.name.trim() || this.editorKey || '工作單';
  }

  editorSubtasks(): readonly WorkSubtask[] {
    const editingId = this.editingId();
    if (!editingId) return [];
    return this.store.workItems().find((item) => item.id === editingId)?.subtasks ?? [];
  }

  editorComments(): readonly { author: string; content: string; time: string; mentions?: string[] }[] {
    const editingId = this.editingId();
    if (!editingId) return [];
    return this.store.workItems().find((item) => item.id === editingId)?.comments ?? [];
  }

  editorHistory(): readonly { author: string; content: string; time: string; mentions?: string[] }[] {
    const editingId = this.editingId();
    if (!editingId) return [];
    return this.store.workItems().find((item) => item.id === editingId)?.history ?? [];
  }

  editorCurrentUser(): string {
    return this.store.currentUserName;
  }

  personInitial(name: string): string {
    const trimmed = name.trim();
    return trimmed ? trimmed.slice(0, 1).toUpperCase() : '?';
  }

  projectOptions(): readonly NoahSelectOption[] {
    return this.store.projects().map((project) => ({
      value: project.id,
      label: project.name,
    }));
  }

  dependencyOptions(): readonly NoahSelectOption[] {
    const editingId = this.editingId();
    return this.projectItems()
      .filter((item) => item.id !== editingId)
      .map((item) => ({ value: item.id, label: `${item.key} ${item.name}` }));
  }

  editorCreatedDateLabel(): string {
    const createdAt = this.editorCreatedAt.trim();
    if (!createdAt) return '—';
    return this.createdAtLabel(createdAt);
  }

  editorProjectLabels(): string {
    const names = this.projectIds
      .map((id) => this.store.projects().find((project) => project.id === id)?.name ?? id);
    return names.join('、');
  }

  editorDependencyLabels(): string {
    if (!this.dependencies.length) return '';
    return this.dependencies
      .map((id) => {
        const item = this.store.workItems().find((entry) => entry.id === id);
        return item ? item.key : id;
      })
      .join('、');
  }

  commentSegments(content: string): CommentSegment[] {
    const members = this.assignableMemberOptions().map((option) => option.value)
      .sort((left, right) => right.length - left.length);
    if (!members.length) return [{ text: content, mention: false }];
    const pattern = new RegExp(`@(?:${members.map((name) => this.escapeRegExp(name)).join('|')})`, 'g');
    const segments: CommentSegment[] = [];
    let lastIndex = 0;
    for (const match of content.matchAll(pattern)) {
      const start = match.index ?? 0;
      if (start > lastIndex) {
        segments.push({ text: content.slice(lastIndex, start), mention: false });
      }
      segments.push({ text: match[0], mention: true });
      lastIndex = start + match[0].length;
    }
    if (lastIndex < content.length) {
      segments.push({ text: content.slice(lastIndex), mention: false });
    }
    return segments.length ? segments : [{ text: content, mention: false }];
  }

  toggleEditorSubtask(subtaskIndex: number, event: Event): void {
    const editingId = this.editingId();
    if (!editingId) return;
    const target = event.target;
    const done = target instanceof HTMLInputElement ? target.checked : false;
    this.store.toggleWorkItemSubtask(editingId, subtaskIndex, done);
  }

  beginSubtaskDraft(): void {
    this.editingSubtaskIndex.set(null);
    this.subtaskDraftOpen.set(true);
    this.subtaskDraft.set('');
    this.subtaskAssigneeDraft.set('');
    this.subtaskDueDateDraft.set('');
  }

  cancelSubtaskDraft(): void {
    this.subtaskDraftOpen.set(false);
    this.subtaskDraft.set('');
    this.subtaskAssigneeDraft.set('');
    this.subtaskDueDateDraft.set('');
  }

  updateSubtaskDraft(event: Event): void {
    this.subtaskDraft.set(this.readInputValue(event));
  }

  submitSubtaskDraft(): void {
    const editingId = this.editingId();
    const title = this.subtaskDraft().trim();
    if (!editingId || !title) return;
    this.store.addWorkItemSubtask(
      editingId,
      title,
      this.subtaskAssigneeDraft(),
      this.subtaskDueDateDraft(),
    );
    this.cancelSubtaskDraft();
  }

  beginSubtaskEdit(index: number, event?: Event): void {
    event?.stopPropagation();
    const subtask = this.editorSubtasks()[index];
    if (!subtask) return;
    this.subtaskDraftOpen.set(false);
    this.editingSubtaskIndex.set(index);
    this.editingSubtaskTitle.set(subtask.title);
    this.editingSubtaskAssignee.set(subtask.assignee);
    this.editingSubtaskDueDate.set(subtask.dueDate);
  }

  cancelSubtaskEdit(): void {
    this.editingSubtaskIndex.set(null);
    this.editingSubtaskTitle.set('');
    this.editingSubtaskAssignee.set('');
    this.editingSubtaskDueDate.set('');
  }

  updateEditingSubtaskTitle(event: Event): void {
    this.editingSubtaskTitle.set(this.readInputValue(event));
  }

  submitSubtaskEdit(): void {
    const editingId = this.editingId();
    const index = this.editingSubtaskIndex();
    const title = this.editingSubtaskTitle().trim();
    if (!editingId || index === null || !title) return;
    this.store.updateWorkItemSubtask(editingId, index, {
      title,
      assignee: this.editingSubtaskAssignee(),
      dueDate: this.editingSubtaskDueDate(),
    });
    this.cancelSubtaskEdit();
  }

  changeEditorFeedTab(tab: 'comments' | 'activity'): void {
    this.editorFeedTab.set(tab);
  }

  updateCommentDraft(event: Event): void {
    this.commentDraft.set(this.readInputValue(event));
  }

  insertCommentMention(member: string): void {
    const name = member.trim();
    if (!name) return;
    const current = this.commentDraft();
    const prefix = !current || current.endsWith(' ') || current.endsWith('\n') ? '' : ' ';
    this.commentDraft.set(`${current}${prefix}@${name} `);
  }

  submitComment(): void {
    const editingId = this.editingId();
    const content = this.commentDraft().trim();
    if (!editingId || !content) return;
    this.store.addWorkItemComment(editingId, content, this.extractMentions(content));
    this.clearCommentDraft();
  }

  clearCommentDraft(): void {
    this.commentDraft.set('');
  }

  submitCommentOnEnter(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.key !== 'Enter' || keyboardEvent.shiftKey || keyboardEvent.isComposing) return;
    keyboardEvent.preventDefault();
    this.submitComment();
  }

  editorStatusLabel(): string {
    return this.statusOptions.find((option) => option.value === this.status)?.label ?? this.status;
  }

  editorPlacementLabel(): string {
    return this.placementOptions().find((option) => option.value === this.placementValue)?.label
      ?? '未分類';
  }

  editorDueDateLabel(): string {
    return this.dueDateLabel(this.dueDate);
  }

  editorUploadFiles(): readonly NoahFileUploadItem[] {
    return this.editorAttachments.map((name) => ({ name }));
  }

  editorImageAttachments(): readonly string[] {
    return this.editorAttachments.filter((name) => this.isImageAttachment(name));
  }

  attachmentPreviewUrl(name: string): string {
    return this.localImageUrls.get(name)
      ?? `https://picsum.photos/seed/${encodeURIComponent(name)}/640/360`;
  }

  addEditorImages(files: File[]): void {
    const next = [...this.editorAttachments];
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      const name = this.uniqueAttachmentName(this.pasteImageName(file), next);
      next.push(name);
      this.localImageUrls.set(name, URL.createObjectURL(file));
    }
    this.editorAttachments = next;
    this.persistEditorAttachments();
  }

  pasteEditorImages(event: ClipboardEvent): void {
    const files = this.filesFromClipboard(event);
    if (!files.length) return;
    event.preventDefault();
    this.addEditorImages(files);
  }

  private filesFromClipboard(event: ClipboardEvent): File[] {
    const data = event.clipboardData;
    if (!data) return [];
    const fromFiles = Array.from(data.files ?? []).filter((file) => file.type.startsWith('image/'));
    if (fromFiles.length) return fromFiles;
    const fromItems: File[] = [];
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file?.type.startsWith('image/')) fromItems.push(file);
    }
    return fromItems;
  }

  private pasteImageName(file: File): string {
    const raw = file.name?.trim();
    if (raw && raw !== 'image.png' && raw !== 'image.jpg') return raw;
    const ext = file.type === 'image/jpeg' ? 'jpg'
      : file.type === 'image/webp' ? 'webp'
        : file.type === 'image/gif' ? 'gif'
          : 'png';
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    return `paste-${stamp}.${ext}`;
  }

  removeEditorAttachment(name: string): void {
    this.editorAttachments = this.editorAttachments.filter((item) => item !== name);
    const url = this.localImageUrls.get(name);
    if (url) {
      URL.revokeObjectURL(url);
      this.localImageUrls.delete(name);
    }
    this.persistEditorAttachments();
  }

  removeEditorAttachmentAt(index: number): void {
    const name = this.editorAttachments[index];
    if (!name) return;
    this.removeEditorAttachment(name);
  }

  private persistEditorAttachments(): void {
    const editingId = this.editingId();
    if (!editingId) return;
    this.store.setWorkItemAttachments(editingId, this.editorAttachments);
  }

  private uniqueAttachmentName(fileName: string, existing: readonly string[]): string {
    if (!existing.includes(fileName)) return fileName;
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot) : '';
    let index = 2;
    let next = `${stem}-${index}${ext}`;
    while (existing.includes(next)) {
      index += 1;
      next = `${stem}-${index}${ext}`;
    }
    return next;
  }

  private isImageAttachment(name: string): boolean {
    return /\.(png|jpe?g|gif|webp|svg)$/i.test(name);
  }

  deleteCard(item: WorkItem): void {
    if (this.readOnly()) return;
    this.deleteConfirmation.open(
      {
        title: `刪除工作單「${item.name}」？`,
        message: '刪除後無法復原。',
      },
      async () => {
        this.store.deleteWorkItem(item.id);
        if (this.editingId() === item.id) this.closeEditor();
      },
    );
  }

  deleteTask(): void {
    const editingId = this.editingId();
    if (!editingId) return;
    const item = this.projectItems().find((entry) => entry.id === editingId);
    if (!item) return;
    this.deleteCard(item);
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
    transfer.setData('text/plain', workItemId);
    transfer.effectAllowed = 'move';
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
    ghost.removeAttribute('draggable');
    const radius = getComputedStyle(card).borderRadius;
    ghost.style.position = 'fixed';
    ghost.style.top = '-1000px';
    ghost.style.left = '-1000px';
    ghost.style.width = `${card.offsetWidth}px`;
    ghost.style.borderRadius = radius;
    ghost.style.overflow = 'hidden';
    ghost.style.opacity = '0.92';
    ghost.style.pointerEvents = 'none';
    document.body.appendChild(ghost);

    const rect = card.getBoundingClientRect();
    transfer.setDragImage(ghost, event.clientX - rect.left, event.clientY - rect.top);
    requestAnimationFrame(() => ghost.remove());
  }

  allowDrop(event: DragEvent, groupId?: string): void {
    if (!this.canDragCards() || groupId === 'done') return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  }

  enterLane(event: DragEvent, groupId: string): void {
    if (!this.canDragCards() || groupId === 'done') return;
    event.preventDefault();
    const workItemId = this.draggedWorkItemId;
    if (!workItemId || this.draggedLaneId === groupId) return;
    this.draggedLaneId = groupId;
  }

  async dropTask(event: DragEvent, groupId: string): Promise<void> {
    if (!this.canDragCards() || groupId === 'done') return;
    event.preventDefault();

    const workItemId = event.dataTransfer?.getData('text/plain') || this.draggedWorkItemId;
    if (!workItemId) {
      this.endDragging();
      return;
    }

    const isWorkflow = groupId === 'uncategorized' ||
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
        this.toast.showError(error.status === 409
          ? '這張工作單的工作流已變更，請重新載入再試。'
          : '工作單移動失敗，請稍後再試。');
      } else {
        this.toast.showError(error instanceof Error ? error.message : '工作單移動失敗。');
      }
    }
  }

  private readonly untaggedGroupId = '__untagged__';

  private groupsByWorkflow(items: readonly WorkItem[]): WorkflowGroup[] {
    const workflows = this.projectWorkflows();
    const doneItems = items.filter(item => item.status === 'done');
    const activeItems = items.filter(item => item.status !== 'done');
    const uncategorized = activeItems.filter((item) => !item.roadmapLaneId
    || !workflows.some((workflow) => workflow.id === item.roadmapLaneId));
    return [
      {
        id: 'uncategorized',
        label: '未分類',
        tone: 'neutral',
        editable: false,
        completed: this.isLaneCompleted(uncategorized),
        items: this.laneItemsWithDoneLast(uncategorized),
      },
      ...workflows.map((workflow) => {
        const laneItems = items.filter((item) => item.roadmapLaneId === workflow.id);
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
        id: 'done',
        label: '已完成',
        tone: 'neutral',
        editable: false,
        completed: true,
        items: this.laneItemsWithDoneLast(doneItems),
      },
    ];
  }

  private groupsByMember(items: readonly WorkItem[]): WorkflowGroup[] {
    const names = [...new Set([
      ...this.store.members.map((member) => member.name),
      ...items.flatMap((item) => item.assignees),
    ])];
    const ordered = [
      ...names
        .filter((name) => name !== '未指派')
        .sort((left, right) => left.localeCompare(right, 'zh-Hant')),
      '未指派',
    ];
    return ordered.map((name, index) => {
      const laneItems = items.filter((item) =>
        name === '未指派' ? item.assignees.length === 0 : item.assignees.includes(name));
      return {
        id: name,
        label: name,
        tone: name === '未指派' ? 'neutral' as const : this.toneForIndex(index),
        editable: false,
        completed: this.isLaneCompleted(laneItems),
        items: this.laneItemsWithDoneLast(laneItems),
      };
    });
  }

  private groupsByTag(items: readonly WorkItem[]): WorkflowGroup[] {
    const tags = [...new Set(
      items
        .map((item) => this.primaryTag(item))
        .filter((tag) => tag !== this.untaggedGroupId),
    )].sort((left, right) => left.localeCompare(right, 'zh-Hant'));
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
        label: '無標籤',
        tone: 'neutral' as const,
        editable: false,
        completed: this.isLaneCompleted(untagged),
        items: this.laneItemsWithDoneLast(untagged),
      },
    ];
  }

  private toneForIndex(index: number): WorkflowTone {
    const tones = this.workflowTones.filter((tone) => tone !== 'neutral');
    return tones[index % tones.length] ?? 'brand';
  }

  private primaryTag(item: WorkItem): string {
    return item.tags[0] ?? this.untaggedGroupId;
  }

  private moveCardToGroup(workItemId: string, groupId: string): void {
    const mode = this.boardSort();
    if (mode === 'member') {
      this.store.moveWorkItemAssignee(
        workItemId,
        this.draggedLaneId || '',
        groupId || '未指派',
      );
      return;
    }
    if (mode === 'tag') {
      this.store.moveWorkItemToTag(
        workItemId,
        groupId === this.untaggedGroupId ? '' : groupId,
      );
      return;
    }
    this.store.moveRoadmapWorkItem(workItemId, groupId);
  }

  private groupIdForWorkItem(workItemId: string): string {
    const item = this.store.workItems().find((entry) => entry.id === workItemId);
    if (!item) return 'uncategorized';
    const mode = this.boardSort();
    if (mode === 'member') return item.assignees[0] || '未指派';
    if (mode === 'tag') return this.primaryTag(item);
    return item.roadmapLaneId || 'uncategorized';
  }

  private laneItemsWithDoneLast(items: readonly WorkItem[]): WorkItem[] {
    const settlingIds = this.settlingDoneIds();
    const active: WorkItem[] = [];
    const done: WorkItem[] = [];
    for (const item of items) {
      if (item.status === 'done' && !settlingIds.has(item.id)) done.push(item);
      else active.push(item);
    }
    return [
      ...active.sort((left, right) => left.key.localeCompare(right.key, 'zh-Hant')),
      ...done.sort((left, right) => left.key.localeCompare(right.key, 'zh-Hant')),
    ];
  }

  private hasActiveBoardFilters(): boolean {
    return !!this.query().trim() || !!this.memberFilter() || !!this.categoryFilter();
  }

  private isLaneVisible(items: readonly WorkItem[]): boolean {
    if (items.length === 0) return !this.hasActiveBoardFilters();
    return true;
  }

  private isLaneCompleted(items: readonly WorkItem[]): boolean {
    if (items.length === 0) return false;
    const settlingIds = this.settlingDoneIds();
    return items.every((item) => item.status === 'done' && !settlingIds.has(item.id));
  }

  stopCardAction(event: Event): void {
    event.stopPropagation();
  }

  readonly pendingCardAssignees = signal(new Map<string, readonly string[]>());

  async changeCardAssignees(workItemId: string, memberIds: readonly string[]): Promise<void> {
    if (this.readOnly()) return;

    const next = [...new Set(memberIds.filter(Boolean))];
    this.pendingCardAssignees.update((pending) => new Map(pending).set(workItemId, next));

    try {
      await this.store.saveWorkItemField(workItemId, 'assigneeIds', next);
    } catch (error) {
      this.toast.showError(error instanceof HttpErrorResponse && error.status === 409
        ? '這張工作單的指派已被更新，請重新載入再試。'
        : error instanceof HttpErrorResponse
          ? '指派更新失敗，請稍後再試。'
          : error instanceof Error ? error.message : '指派更新失敗。');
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

  private assigneeNamesFor(memberIds: readonly string[]): string[] {
    return memberIds
      .map((id) => this.store.members.find((member) => member.id === id)?.name ?? '')
      .filter((name) => !!name);
  }

  private idsForNames(names: readonly string[]): string[] {
    return names.map((name) => {
      const matches = this.store.members.filter((member) => member.name === name);
      return matches.length === 1 ? matches[0].id : '';
    });
  }

  private setLocalAssignees(names: readonly string[]): void {
    this.assignees = [...names];
    this.assigneeIds = this.idsForNames(names);
  }

  assignableMemberOptions(): readonly NoahSelectOption[] {
    return this.store.members.map((member) => ({
      value: member.name,
      label: member.name,
      description: member.email,
    }));
  }

  assigneeLabel(assignees: readonly string[]): string {
    return assignees.length ? assignees.join('、') : '未指派';
  }

  openCreateWorkflow(): void {
    if (this.readOnly()) return;
    this.editingLaneId.set(null);
    this.laneName = '';
    this.laneTone = 'brand';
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
        message: '水道內的工作單會移到未分類。',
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
    const remaining = items.filter((item) => item.status !== 'done').length;
    return `${remaining}/${total}`;
  }

  laneProgressLabel(items: readonly WorkItem[]): string {
    const total = items.length;
    const remaining = items.filter((item) => item.status !== 'done').length;
    return `待完成 ${remaining}，共 ${total} 張工作單`;
  }

  laneDotClass(tone: WorkflowTone): string {
    return `u-size-12 u-rounded-full u-shrink-0 ${this.laneSolidBgClass(tone)}`;
  }

  laneIconClass(tone: WorkflowTone): string {
    if (tone === 'info') return 'u-text-info';
    if (tone === 'success') return 'u-text-success';
    if (tone === 'warning') return 'u-text-warning';
    if (tone === 'danger') return 'u-text-danger';
    if (tone === 'neutral') return 'u-text-secondary';
    return 'u-text-brand';
  }

  laneHoverTextClass(tone: WorkflowTone): string {
    if (tone === 'info') return 'u-hover-text-info';
    if (tone === 'success') return 'u-hover-text-success';
    if (tone === 'warning') return 'u-hover-text-warning';
    if (tone === 'danger') return 'u-hover-text-danger';
    if (tone === 'neutral') return 'u-hover-text-secondary';
    return 'u-hover-text-brand';
  }

  activateDueDatePicker(event: Event): void {
    const current = event.currentTarget;
    if (!(current instanceof HTMLElement)) return;
    const target = event.target;
    if (target instanceof Element && target.closest('noah-date-picker')) return;
    const trigger = current.querySelector('.noah-date-picker__inline');
    if (trigger instanceof HTMLElement) trigger.click();
  }

  laneToneSwatchClass(tone: WorkflowTone, selected: boolean): string {
    const border = selected ? 'u-border-brand' : 'u-border';
    return `u-size-28 u-rounded u-shrink-0 ${border} ${this.laneSolidBgClass(tone)}`;
  }

  private laneBorderTopClass(tone: WorkflowTone): string {
    if (tone === 'info') return 'u-border-t-info';
    if (tone === 'success') return 'u-border-t-success';
    if (tone === 'warning') return 'u-border-t-warning';
    if (tone === 'danger') return 'u-border-t-danger';
    if (tone === 'neutral') return 'u-border-t-muted';
    return 'u-border-t-brand';
  }

  private laneFaintBgClass(tone: WorkflowTone): string {
    if (tone === 'info') return 'u-bg-info-faint';
    if (tone === 'success') return 'u-bg-success-faint';
    if (tone === 'warning') return 'u-bg-warning-faint';
    if (tone === 'danger') return 'u-bg-danger-faint';
    if (tone === 'neutral') return 'u-bg-muted-faint';
    return 'u-bg-brand-faint';
  }

  private laneSolidBgClass(tone: WorkflowTone): string {
    if (tone === 'info') return 'u-bg-info';
    if (tone === 'success') return 'u-bg-success';
    if (tone === 'warning') return 'u-bg-warning';
    if (tone === 'danger') return 'u-bg-danger';
    if (tone === 'neutral') return 'u-bg-muted';
    return 'u-bg-brand';
  }

  async toggleCardDone(workItemId: string, done: boolean, event?: Event): Promise<void> {
    if (this.readOnly()) return;

    const item = this.store.workItems().find((entry) => entry.id === workItemId);
    if (!item) return;

    const checkbox = event?.target instanceof HTMLInputElement ? event.target : null;
    if (checkbox) {
      checkbox.checked = item.status === 'done';
      checkbox.disabled = true;
    }

    this.clearCompleteSettle(workItemId);
    try {
      await this.store.saveWorkItemField(workItemId, 'status', done ? 'done' : 'todo');
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        this.toast.showError(error.status === 409
          ? '這張工作單的狀態已變更，請重新載入再試。'
          : '工作單狀態更新失敗，請稍後再試。');
      } else {
        this.toast.showError(error instanceof Error ? error.message : '工作單狀態更新失敗。');
      }
      return;
    } finally {
      if (checkbox?.isConnected) {
        checkbox.checked = this.store.workItems().find((entry) => entry.id === workItemId)?.status === 'done';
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
    if (status === 'todo' || status === 'doing' || status === 'done') {
      this.store.updateWorkItemStatus(workItemId, status);
    }
  }

  availableTagOptions(item: WorkItem): readonly NoahSelectOption[] {
    return this.tagOptionsFor(item.tags);
  }

  availableDraftTagOptions(): readonly NoahSelectOption[] {
    return this.tagOptionsFor(this.tags);
  }

  private readonly pendingCardTags = new Map<string, readonly string[]>();

  addCardTag(workItemId: string, tag: string): void {
    const nextTag = tag.trim();
    if (!nextTag) return;
    void this.changeCardTags(workItemId, (tags) => tags.includes(nextTag) ? tags : [...tags, nextTag]);
  }

  removeCardTag(workItemId: string, tag: string): void {
    void this.changeCardTags(workItemId, (tags) => tags.filter((current) => current !== tag));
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
    if (previous.length === next.length && previous.every((tag, index) => tag === next[index])) return;

    this.pendingCardTags.set(workItemId, next);
    try {
      await this.saveWorkItemList(workItemId, 'tags', next);
    } finally {
      if (this.pendingCardTags.get(workItemId) === next) this.pendingCardTags.delete(workItemId);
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

  addDraftTag(tag: string): void {
    const nextTag = tag.trim();
    if (!nextTag || this.tags.includes(nextTag)) return;
    this.tags = [...this.tags, nextTag];
    this.persistTagsWhileEditing();
  }

  removeDraftTag(tag: string): void {
    this.tags = this.tags.filter((current) => current !== tag);
    this.persistTagsWhileEditing();
  }

  private persistTagsWhileEditing(): void {
    if (this.editingField() !== 'tags') return;
    void this.saveEditedWorkItemList('tags', 'tags', this.tags);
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
    document.addEventListener('pointerdown', this.onTagToneMenuOutside, true);
  }

  closeTagToneMenu(): void {
    if (!this.tagToneMenuOpen()) return;
    this.tagToneMenuOpen.set(false);
    this.editingTagName.set('');
    this.editingTagTone.set('indigo');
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
    panel.style.display = open ? 'inline-flex' : 'none';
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
    panel.style.position = 'fixed';
    panel.style.zIndex = '320';
    panel.style.width = 'max-content';
    panel.style.top = '0px';
    panel.style.left = '0px';
    const rect = trigger.getBoundingClientRect();
    const menuWidth = panel.offsetWidth || 168;
    const menuHeight = panel.offsetHeight || 44;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - menuWidth - 8);
    const openUp = window.innerHeight - rect.bottom < menuHeight + 8 && rect.top > menuHeight + 8;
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
    if (target instanceof Element && target.closest('[data-tag-tone-trigger]')) return;
    if (this.tagToneMenuRef?.nativeElement.contains(target)) return;
    this.closeTagToneMenu();
  };

  private teardownTagToneMenuListeners(): void {
    document.removeEventListener('pointerdown', this.onTagToneMenuOutside, true);
  }

  private tagOptionsFor(usedTags: readonly string[]): readonly NoahSelectOption[] {
    const used = new Set(usedTags);
    const pool = new Set<string>([
      ...this.quickTagPresets,
      ...this.categoryOptions().map((option) => option.value),
    ]);
    return [...pool]
      .filter((tag) => !used.has(tag))
      .sort((left, right) => left.localeCompare(right, 'zh-Hant'))
      .map((tag) => ({ value: tag, label: tag }));
  }

  updateName(event: Event): void { this.name = this.readInputValue(event); }
  updateDescription(event: Event): void { this.description = this.readInputValue(event); }

  changePlacement(value: string): void {
    this.roadmapLaneId = value === 'uncategorized' ? '' : value;
    this.plannedMonth = '';
  }

  changeStatus(value: string): void {
    if (value === 'todo' || value === 'doing' || value === 'done') this.status = value;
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
      if (!this.subtaskMenuOpen() || this.subtaskMenuTrigger !== trigger) return;
      this.positionSubtaskMenu(trigger);
    });
    this.teardownSubtaskMenuListeners();
    document.addEventListener('pointerdown', this.onSubtaskMenuOutside, true);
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
    panel.style.display = open ? 'block' : 'none';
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
    panel.style.position = 'fixed';
    panel.style.zIndex = '320';
    panel.style.width = 'max-content';
    panel.style.minWidth = '14rem';
    panel.style.maxWidth = '20rem';
    panel.style.top = '0px';
    panel.style.left = '0px';
    const rect = trigger.getBoundingClientRect();
    const menuWidth = panel.offsetWidth || 192;
    const menuHeight = panel.offsetHeight || 160;
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - menuWidth - 8);
    const openUp = window.innerHeight - rect.bottom < menuHeight + 8 && rect.top > menuHeight + 8;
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
    if (target instanceof Element && target.closest('[data-subtask-menu-trigger]')) return;
    if (this.subtaskMenuRef?.nativeElement.contains(target)) return;
    this.closeSubtaskMenu();
  };

  private teardownSubtaskMenuListeners(): void {
    document.removeEventListener('pointerdown', this.onSubtaskMenuOutside, true);
  }

  createdAtLabel(value: string): string {
    return this.dateOnlyLabel(value);
  }

  dueDateLabel(value: string): string {
    if (!value.trim()) return '未設定';
    return this.dateOnlyLabel(value);
  }

  async changeCardDueDate(workItemId: string, dueDate: string): Promise<void> {
    if (this.readOnly()) return;
    try {
      await this.store.saveWorkItemField(workItemId, 'dueDate', dueDate);
    } catch (error) {
      this.toast.showError(error instanceof HttpErrorResponse && error.status === 409
        ? '這張工作單的截止日已被更新，請重新載入再試。'
        : error instanceof HttpErrorResponse
          ? '截止日更新失敗，請稍後再試。'
          : error instanceof Error ? error.message : '截止日更新失敗。');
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
    if (diffMs < 0) return '剛剛';
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 1) return '剛剛';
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
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (!match) return null;
    const [, year, month, day, hour = '0', minute = '0'] = match;
    return new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  }

  cardClass(item: WorkItem): string {
    const base = 'u-grid u-gap-md u-rounded-lg u-p-md u-bg-white u-border u-shadow-sm u-cursor-pointer';
    if (item.status !== 'done') return base;
    if (this.settlingDoneIds().has(item.id)) return `${base} u-complete-settle`;
    return `${base} u-opacity-60`;
  }

  titleClass(status: WorkStatus): string {
    const base = 'u-flex-1 u-min-w-0 u-text-start u-text-md u-font-semibold u-line-clamp-2';
    return status === 'done' ? `${base} u-line-through u-text-muted` : base;
  }

  private taskDraft(): RoadmapTaskDraft {
    return {
      name: this.name,
      description: this.description,
      plannedMonth: this.plannedMonth,
      roadmapLaneId: this.roadmapLaneId,
      status: this.status,
      assignees: [...this.assignees],
      assigneeIds: [...this.assigneeIds],
      collaborators: [...this.collaborators],
      startDate: this.startDate,
      dueDate: this.dueDate,
      tags: [...this.tags],
    };
  }

  private fillEditorFromItem(item: WorkItem): void {
    this.editingId.set(item.id);
    this.name = item.name;
    this.description = item.description;
    this.plannedMonth = item.plannedMonth;
    this.roadmapLaneId = item.roadmapLaneId;
    this.status = item.status;
    this.assignees = [...item.assignees];
    this.assigneeIds = [...item.assigneeIds];
    this.collaborators = [...item.collaborators];
    this.startDate = item.startDate;
    this.dueDate = item.dueDate;
    this.tags = [...item.tags];
    this.projectIds = item.projectIds.length ? [...item.projectIds] : [item.projectId];
    this.dependencies = [...item.dependencies];
    this.editorCreatedBy = item.createdBy;
    this.editorCreatedAt = item.createdAt;
    this.editorKey = item.key;
    this.editorAttachments = [...item.attachments];
    this.submitted = false;
  }

  private resetEditorSideState(): void {
    this.editorFeedTab.set('comments');
    this.commentDraft.set('');
    this.subtaskDraftOpen.set(false);
    this.subtaskDraft.set('');
    this.subtaskAssigneeDraft.set('');
    this.subtaskDueDateDraft.set('');
    this.cancelSubtaskEdit();
  }

  private extractMentions(content: string): string[] {
    const members = this.assignableMemberOptions().map((option) => option.value);
    return members.filter((name) => content.includes(`@${name}`));
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private syncEditorFromRoute(workItemRef: string | null): void {
    if (!workItemRef) {
      if (this.editorOpen() && this.editingId()) {
        this.editorOpen.set(false);
        this.editingField.set(null);
        this.submitted = false;
      }
      return;
    }
    const item = this.findWorkItemByRef(workItemRef);
    if (!item) return;
    if (this.editorOpen() && this.editingId() === item.id) return;
    this.fillEditorFromItem(item);
    this.editingField.set(null);
    this.editorOpen.set(true);
  }

  private writeWorkItemRoute(workItemRef: string | null): void {
    const current = this.route.snapshot.queryParamMap.get(this.workItemQueryKey);
    if ((workItemRef ?? null) === current) return;
    const scrollPosition = this.viewportScroller.getScrollPosition();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [this.workItemQueryKey]: workItemRef },
      queryParamsHandling: 'merge',
    }).then(() => {
      requestAnimationFrame(() => {
        this.viewportScroller.scrollToPosition(scrollPosition);
      });
    });
  }

  private findWorkItemByRef(workItemRef: string): WorkItem | undefined {
    const normalized = workItemRef.trim().toLocaleLowerCase('zh-Hant');
    return this.store.workItems().find((item) =>
      item.id === workItemRef
      || item.key === workItemRef
      || item.id.toLocaleLowerCase('zh-Hant') === normalized
      || item.key.toLocaleLowerCase('zh-Hant') === normalized);
  }

  private readInputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target.value : '';
  }
}
