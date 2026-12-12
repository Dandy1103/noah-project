import { HttpErrorResponse } from "@angular/common/http";
import {
  Component,
  DestroyRef,
  HostListener,
  Injectable,
  Input,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { ToastService } from "@dandy1103/common";
import {
  NoahButtonComponent,
  NoahDatePickerComponent,
  NoahDialogComponent,
  NoahFileUploadComponent,
  NoahIconButtonComponent,
  NoahInputComponent,
  NoahSelectComponent,
  NoahSuggestMenuComponent,
  type NoahFileUploadItem,
  type NoahSelectOption,
} from "@dandy1103/ui";
import type {
  RoadmapTaskDraft,
  WorkItem,
  WorkStatus,
  WorkTagTone,
} from "../../../../core/project-workspace.model";
import { ProjectWorkspaceStore } from "../../../../core/project-workspace.store";
import { WorkItemDiscussionComponent } from "../work-item-discussion/work-item-discussion.component";
import {
  WorkItemSubtasksComponent,
  type WorkItemSubtaskAction,
} from "../work-item-subtasks/work-item-subtasks.component";
import { WorkItemImageUploadComponent } from "./work-item-image-upload/work-item-image-upload.component";
import type { newWorkItemDefaults } from "./work-item-editor-defaults";

type EditorField =
  | "name"
  | "description"
  | "placement"
  | "status"
  | "assignees"
  | "collaborators"
  | "startDate"
  | "dueDate"
  | "tags"
  | "projects"
  | "dependencies";

export type WorkItemEditorRequest =
  | {
      kind: "create";
      projectId: string;
      defaults: ReturnType<typeof newWorkItemDefaults>;
    }
  | { kind: "edit"; item: WorkItem };

export type WorkItemListField =
  "tags" | "collaborators" | "projectIds" | "dependencies";

@Injectable()
export class WorkItemImagePreviews {
  readonly urls = new Map<string, string>();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      for (const url of this.urls.values()) URL.revokeObjectURL(url);
      this.urls.clear();
    });
  }
}

export async function persistAssigneeIds(
  store: ProjectWorkspaceStore,
  toast: ToastService,
  workItemId: string,
  next: readonly string[],
): Promise<void> {
  try {
    await store.saveWorkItemField(workItemId, "assigneeIds", next);
  } catch (error) {
    toast.showError(
      error instanceof HttpErrorResponse && error.status === 409
        ? "這張工作單的指派已被更新，請重新載入再試。"
        : error instanceof HttpErrorResponse
          ? "指派更新失敗，請稍後再試。"
          : error instanceof Error
            ? error.message
            : "指派更新失敗。",
    );
  }
}

export async function persistWorkItemList(
  store: ProjectWorkspaceStore,
  toast: ToastService,
  item: WorkItem | undefined,
  field: WorkItemListField,
  next: readonly string[],
): Promise<boolean> {
  const workItemId = item?.id ?? "";
  if (!item || store.currentProjectReadOnly()) return false;
  if (item.projectId !== store.currentProjectId()) {
    toast.showError("請從工作單原本所屬的專案編輯。");
    return false;
  }

  const labels = {
    tags: "標籤",
    collaborators: "協作者",
    projectIds: "關聯專案",
    dependencies: "相關工作單",
  };
  const label = labels[field];
  try {
    await store.saveWorkItemField(workItemId, field, next);
    return true;
  } catch (error) {
    toast.showError(
      error instanceof HttpErrorResponse && error.status === 409
        ? `這張工作單的${label}已被更新，請重新載入再試。`
        : error instanceof HttpErrorResponse
          ? error.error?.message || `${label}更新失敗，請稍後再試。`
          : error instanceof Error
            ? error.message
            : `${label}更新失敗。`,
    );
    return false;
  }
}

@Component({
  selector: "app-work-item-editor",
  standalone: true,
  imports: [
    NoahButtonComponent,
    NoahDatePickerComponent,
    NoahDialogComponent,
    NoahFileUploadComponent,
    NoahIconButtonComponent,
    NoahInputComponent,
    NoahSelectComponent,
    NoahSuggestMenuComponent,
    WorkItemDiscussionComponent,
    WorkItemSubtasksComponent,
    WorkItemImageUploadComponent,
  ],
  templateUrl: "./work-item-editor.component.html",
  host: { class: "u-block" },
})
export class WorkItemEditorComponent {
  readonly store = inject(ProjectWorkspaceStore);
  readonly readOnly = this.store.currentProjectReadOnly;
  private readonly toast = inject(ToastService);
  readonly tagToneMenuOpen = input(false);
  readonly editingTagName = input("");
  readonly availableTags =
    input.required<(used: readonly string[]) => readonly NoahSelectOption[]>();
  readonly closed = output<void>();
  readonly deleteRequested = output<WorkItem>();
  readonly tagToneRequested = output<{ tag: string; event: Event }>();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.discardImageUploadDraft());
  }

  @Input({ required: true })
  set request(request: WorkItemEditorRequest | null) {
    this.closeImageUploadDialog();
    if (!request) {
      this.editorOpen.set(false);
      this.editingField.set(null);
      this.submitted = false;
      return;
    }
    if (request.kind === "create") {
      this.startNew(request);
      return;
    }
    this.fillEditorFromItem(request.item);
    this.editingField.set(null);
    this.editorOpen.set(true);
  }

  private startNew(
    request: Extract<WorkItemEditorRequest, { kind: "create" }>,
  ): void {
    this.editingId.set(null);
    this.name = "";
    this.description = "";
    this.plannedMonth = "";
    this.status = "todo";
    this.startDate = "";
    this.dueDate = "";
    this.collaborators = [];
    this.projectIds = [request.projectId];
    this.dependencies = [];
    this.editorCreatedAt = "";
    this.editorKey = "";
    this.editorAttachments = [];
    this.submitted = false;
    const defaults = request.defaults;
    this.roadmapLaneId = defaults.roadmapLaneId;
    this.setLocalAssignees(defaults.assignees);
    this.tags = defaults.tags;
    this.editingField.set(null);
    this.editorOpen.set(true);
  }

  cancelFieldEditFromKeyboard(): boolean {
    if (!this.editorOpen() || !this.editingField()) return false;
    this.cancelFieldEdit();
    return true;
  }

  openTagToneMenu(tag: string, event: Event): void {
    this.tagToneRequested.emit({ tag, event });
  }

  readonly editorOpen = signal(false);

  readonly imageUploadOpen = signal(false);

  readonly imageUploadDraft = signal<readonly NoahFileUploadItem[]>([]);

  readonly imageUploadPreview = computed(() => {
    const draft = this.imageUploadDraft()[0];
    return draft ? this.attachmentPreviewUrl(draft.name) : "";
  });

  readonly editingField = signal<EditorField | null>(null);

  readonly editingId = signal<string | null>(null);

  name = "";

  description = "";

  plannedMonth = "";

  roadmapLaneId = "";

  status: WorkStatus = "todo";

  assignees: string[] = [];

  assigneeIds: string[] = [];

  collaborators: string[] = [];

  startDate = "";

  dueDate = "";

  tags: string[] = [];

  projectIds: string[] = [];

  dependencies: string[] = [];

  editorCreatedAt = "";

  editorKey = "";

  editorAttachments: string[] = [];

  submitted = false;

  private readonly localImageUrls = inject(WorkItemImagePreviews).urls;

  readonly statusOptions: readonly NoahSelectOption[] = [
    { value: "todo", label: "待處理" },
    { value: "doing", label: "進行中" },
    { value: "done", label: "已完成" },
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

  readonly projectWorkflows = computed(() =>
    this.store.workflowsForProject(this.store.currentProjectId()),
  );

  readonly placementOptions = computed<readonly NoahSelectOption[]>(() => [
    { value: "uncategorized", label: "未分類" },
    ...this.projectWorkflows().map((workflow) => ({
      value: workflow.id,
      label: workflow.name,
    })),
  ]);

  get nameError(): string {
    return this.submitted && !this.name.trim() ? "請輸入工作單名稱" : "";
  }

  get placementValue(): string {
    return this.roadmapLaneId || "uncategorized";
  }

  @HostListener("document:paste", ["$event"])
  pasteIntoImageUploadDialog(event: ClipboardEvent): void {
    if (!this.imageUploadOpen()) return;
    const files = this.filesFromClipboard(event);
    if (!files.length) return;
    event.preventDefault();
    this.stageImageUploadFiles(files);
  }

  @HostListener("document:keydown.enter", ["$event"])
  commitImageUploadFromKeyboard(event: Event): void {
    if (!this.imageUploadOpen() || !this.imageUploadDraft().length) return;
    event.preventDefault();
    this.commitImageUploadDialog();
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
    if (this.editingField() === "name" && !this.name.trim()) {
      this.submitted = true;
      return;
    }
    const field = this.editingField();
    if (field === "name") {
      void this.saveWorkItemName(editingId, this.name.trim());
      return;
    }
    if (field === "description") {
      void this.saveWorkItemDescription(editingId, this.description);
      return;
    }
    this.store.updateRoadmapWorkItem(editingId, this.taskDraft());
    if (field === "projects")
      this.store.setWorkItemProjectIds(editingId, this.projectIds);
    if (field === "dependencies")
      this.store.setWorkItemDependencies(editingId, this.dependencies);
    const updated = this.projectItems().find((entry) => entry.id === editingId);
    if (updated) this.fillEditorFromItem(updated);
    this.submitted = false;
    this.editingField.set(null);
  }

  private readonly savingWorkItemDescriptions = new Set<string>();

  private async saveWorkItemDescription(
    workItemId: string,
    description: string,
  ): Promise<void> {
    if (this.savingWorkItemDescriptions.has(workItemId)) return;
    this.savingWorkItemDescriptions.add(workItemId);
    try {
      await this.store.saveWorkItemField(
        workItemId,
        "description",
        description,
      );
      if (
        this.editingId() !== workItemId ||
        this.editingField() !== "description" ||
        this.description !== description
      )
        return;

      const updated = this.projectItems().find(
        (item) => item.id === workItemId,
      );
      if (updated) this.fillEditorFromItem(updated);
      this.submitted = false;
      this.editingField.set(null);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        this.toast.showError(
          error.status === 409
            ? "這張工作單的說明已被更新，請重新載入再試。"
            : "說明更新失敗，請稍後再試。",
        );
      } else {
        this.toast.showError(
          error instanceof Error ? error.message : "說明更新失敗。",
        );
      }
    } finally {
      this.savingWorkItemDescriptions.delete(workItemId);
    }
  }

  private readonly savingWorkItemNames = new Set<string>();

  private async saveWorkItemName(
    workItemId: string,
    name: string,
  ): Promise<void> {
    if (this.savingWorkItemNames.has(workItemId)) return;
    this.savingWorkItemNames.add(workItemId);

    try {
      await this.store.saveWorkItemField(workItemId, "name", name);

      if (
        this.editingId() !== workItemId ||
        this.editingField() !== "name" ||
        this.name.trim() !== name
      )
        return;

      const updated = this.projectItems().find(
        (item) => item.id === workItemId,
      );
      if (updated) this.fillEditorFromItem(updated);
      this.submitted = false;
      this.editingField.set(null);
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        this.toast.showError(
          error.status === 409
            ? "這張工作單的名稱已被更新，請重新載入再試。"
            : "名稱更新失敗，請稍後再試。",
        );
      } else {
        this.toast.showError(
          error instanceof Error ? error.message : "名稱更新失敗。",
        );
      }
    } finally {
      this.savingWorkItemNames.delete(workItemId);
    }
  }

  private latestSelectSave: symbol | null = null;

  private async saveWorkItemSelectField(
    workItemId: string,
    field: "dueDate" | "status" | "placement",
    value: string,
  ): Promise<void> {
    const request = Symbol();
    this.latestSelectSave = request;
    const label =
      field === "dueDate" ? "截止日" : field === "status" ? "狀態" : "工作流";

    try {
      if (field === "placement") {
        await this.store.saveWorkItemWorkflow(workItemId, value);
      } else {
        await this.store.saveWorkItemField(workItemId, field, value);
      }
      if (
        this.latestSelectSave !== request ||
        this.editingId() !== workItemId ||
        this.editingField() !== field
      )
        return;

      const updated = this.projectItems().find(
        (item) => item.id === workItemId,
      );
      if (updated) this.fillEditorFromItem(updated);
      this.submitted = false;
      this.editingField.set(null);
    } catch (error) {
      if (this.latestSelectSave !== request) return;
      this.toast.showError(
        error instanceof HttpErrorResponse && error.status === 409
          ? `這張工作單的${label}已被更新，請重新載入再試。`
          : error instanceof HttpErrorResponse
            ? `${label}更新失敗，請稍後再試。`
            : error instanceof Error
              ? error.message
              : `${label}更新失敗。`,
      );
    }
  }

  commitSelectField(field: EditorField, value: string): void {
    if (field === "dueDate" || field === "status" || field === "placement") {
      const editingId = this.editingId();
      if (!editingId || this.readOnly()) return;
      if (
        field === "status" &&
        value !== "todo" &&
        value !== "doing" &&
        value !== "done"
      )
        return;
      void this.saveWorkItemSelectField(editingId, field, value);
      return;
    }
    if (field === "startDate") this.startDate = value;
    this.commitFieldEdit();
  }

  async updateAssigneesField(memberIds: readonly string[]): Promise<void> {
    const editingId = this.editingId();
    if (!editingId || this.readOnly()) return;

    const next = [...new Set(memberIds.filter(Boolean))];
    this.assigneeIds = next;
    this.assignees = this.assigneeNamesFor(next);

    await persistAssigneeIds(this.store, this.toast, editingId, next);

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

  private async saveEditedWorkItemList(
    editorField: "tags" | "collaborators" | "projects" | "dependencies",
    field: "tags" | "collaborators" | "projectIds" | "dependencies",
    next: string[],
  ): Promise<void> {
    const editingId = this.editingId();
    if (!editingId || this.readOnly() || this.editingField() !== editorField)
      return;
    this[field] = next;
    const ok = await this.saveWorkItemList(editingId, field, next);

    if (
      this.editingId() !== editingId ||
      this.editingField() !== editorField ||
      this[field] !== next
    )
      return;
    const saved = this.projectItems().find((item) => item.id === editingId);
    if (saved)
      this[field] = [
        ...(saved[field] ?? (field === "projectIds" ? [saved.projectId] : [])),
      ];
    if (ok && field !== "tags") {
      this.submitted = false;
      this.editingField.set(null);
    }
  }

  updateCollaboratorsField(values: readonly string[]): void {
    const next = [
      ...new Set(
        values
          .map((name) => name.trim())
          .filter((name) => name && name !== "未指派"),
      ),
    ];
    void this.saveEditedWorkItemList("collaborators", "collaborators", next);
  }

  updateProjectsField(values: readonly string[]): void {
    const item = this.projectItems().find(
      (entry) => entry.id === this.editingId(),
    );
    if (!item) return;
    const next = [...new Set(values.map((id) => id.trim()).filter(Boolean))];
    if (!next.includes(item.projectId)) next.unshift(item.projectId);
    void this.saveEditedWorkItemList("projects", "projectIds", next);
  }

  updateDependenciesField(values: readonly string[]): void {
    const editingId = this.editingId();
    const next = [
      ...new Set(
        values.map((id) => id.trim()).filter((id) => id && id !== editingId),
      ),
    ];
    void this.saveEditedWorkItemList("dependencies", "dependencies", next);
  }

  closeEditor(): void {
    if (this.imageUploadOpen()) {
      this.closeImageUploadDialog();
      return;
    }
    this.imageUploadOpen.set(false);
    this.editorOpen.set(false);
    this.editingField.set(null);
    this.submitted = false;
    this.closed.emit();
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
    const file = files.find((entry) => entry.type.startsWith("image/"));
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
    const created = this.store.createRoadmapWorkItem(
      this.store.currentProjectId(),
      this.taskDraft(),
    );
    if (this.editorAttachments.length) {
      this.store.setWorkItemAttachments(created.id, this.editorAttachments);
    }
    this.closeEditor();
  }

  editorTitle(): string {
    if (!this.editingId()) return "新增工作單";
    return this.editorKey || "工作單";
  }

  editorEyebrow(): string {
    return "工作看板";
  }

  editorCloseLabel(): string {
    if (!this.editingId()) return "關閉新增工作單視窗";
    return "關閉工作單";
  }

  editorAriaLabel(): string {
    if (!this.editingId()) return "";
    return this.name.trim() || this.editorKey || "工作單";
  }

  readonly editorWorkItem = computed(() => {
    const id = this.editingId();
    return id
      ? this.store.workItems().find((item) => item.id === id)
      : undefined;
  });

  saveDiscussionComment(event: {
    workItemId: string;
    content: string;
    mentions: string[];
  }): void {
    if (this.editingId() !== event.workItemId) return;
    this.store.addWorkItemComment(
      event.workItemId,
      event.content,
      event.mentions,
    );
  }

  readonly formatSubtaskDueDate = (value: string): string =>
    this.dueDateLabel(value);

  saveSubtaskAction(action: WorkItemSubtaskAction): void {
    if (this.editingId() !== action.workItemId) return;
    switch (action.kind) {
      case "add":
        this.store.addWorkItemSubtask(
          action.workItemId,
          action.title,
          action.assignee,
          action.dueDate,
        );
        break;
      case "edit":
        this.store.updateWorkItemSubtask(action.workItemId, action.index, {
          title: action.title,
          assignee: action.assignee,
          dueDate: action.dueDate,
        });
        break;
      case "toggle":
        this.store.toggleWorkItemSubtask(
          action.workItemId,
          action.index,
          action.done,
        );
        break;
    }
  }

  editorCurrentUser(): string {
    return this.store.currentUserName;
  }

  personInitial(name: string): string {
    const trimmed = name.trim();
    return trimmed ? trimmed.slice(0, 1).toUpperCase() : "?";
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
    if (!createdAt) return "—";
    return this.createdAtLabel(createdAt);
  }

  editorProjectLabels(): string {
    const names = this.projectIds.map(
      (id) =>
        this.store.projects().find((project) => project.id === id)?.name ?? id,
    );
    return names.join("、");
  }

  editorDependencyLabels(): string {
    if (!this.dependencies.length) return "";
    return this.dependencies
      .map((id) => {
        const item = this.store.workItems().find((entry) => entry.id === id);
        return item ? item.key : id;
      })
      .join("、");
  }

  editorStatusLabel(): string {
    return (
      this.statusOptions.find((option) => option.value === this.status)
        ?.label ?? this.status
    );
  }

  editorPlacementLabel(): string {
    return (
      this.placementOptions().find(
        (option) => option.value === this.placementValue,
      )?.label ?? "未分類"
    );
  }

  editorDueDateLabel(): string {
    return this.dueDateLabel(this.dueDate);
  }

  editorUploadFiles(): readonly NoahFileUploadItem[] {
    return this.editorAttachments.map((name) => ({ name }));
  }

  editorImageAttachments(): readonly string[] {
    return this.editorAttachments.filter((name) =>
      this.isImageAttachment(name),
    );
  }

  attachmentPreviewUrl(name: string): string {
    return (
      this.localImageUrls.get(name) ??
      `https://picsum.photos/seed/${encodeURIComponent(name)}/640/360`
    );
  }

  addEditorImages(files: File[]): void {
    const next = [...this.editorAttachments];
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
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
    const fromFiles = Array.from(data.files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (fromFiles.length) return fromFiles;
    const fromItems: File[] = [];
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file?.type.startsWith("image/")) fromItems.push(file);
    }
    return fromItems;
  }

  private pasteImageName(file: File): string {
    const raw = file.name?.trim();
    if (raw && raw !== "image.png" && raw !== "image.jpg") return raw;
    const ext =
      file.type === "image/jpeg"
        ? "jpg"
        : file.type === "image/webp"
          ? "webp"
          : file.type === "image/gif"
            ? "gif"
            : "png";
    const stamp = new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14);
    return `paste-${stamp}.${ext}`;
  }

  removeEditorAttachment(name: string): void {
    this.editorAttachments = this.editorAttachments.filter(
      (item) => item !== name,
    );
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

  private uniqueAttachmentName(
    fileName: string,
    existing: readonly string[],
  ): string {
    if (!existing.includes(fileName)) return fileName;
    const dot = fileName.lastIndexOf(".");
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot) : "";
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

  deleteTask(): void {
    const editingId = this.editingId();
    if (!editingId) return;
    const item = this.projectItems().find((entry) => entry.id === editingId);
    if (!item) return;
    this.deleteRequested.emit(item);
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
      .map(
        (id) =>
          this.store.members.find((member) => member.id === id)?.name ?? "",
      )
      .filter((name) => !!name);
  }

  private idsForNames(names: readonly string[]): string[] {
    return names.map((name) => {
      const matches = this.store.members.filter(
        (member) => member.name === name,
      );
      return matches.length === 1 ? matches[0].id : "";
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

  availableDraftTagOptions(): readonly NoahSelectOption[] {
    return this.availableTags()(this.tags);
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
    if (this.editingField() !== "tags") return;
    void this.saveEditedWorkItemList("tags", "tags", this.tags);
  }

  tagTone(tag: string): WorkTagTone {
    return this.store.toneForTag(tag);
  }

  updateName(event: Event): void {
    this.name = this.readInputValue(event);
  }

  updateDescription(event: Event): void {
    this.description = this.readInputValue(event);
  }

  changePlacement(value: string): void {
    this.roadmapLaneId = value === "uncategorized" ? "" : value;
    this.plannedMonth = "";
  }

  changeStatus(value: string): void {
    if (value === "todo" || value === "doing" || value === "done")
      this.status = value;
  }

  createdAtLabel(value: string): string {
    return this.dateOnlyLabel(value);
  }

  dueDateLabel(value: string): string {
    if (!value.trim()) return "未設定";
    return this.dateOnlyLabel(value);
  }

  private dateOnlyLabel(value: string): string {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return value;
    const [, year, month, day] = match;
    return `${year} / ${month} / ${day}`;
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
    this.projectIds = item.projectIds.length
      ? [...item.projectIds]
      : [item.projectId];
    this.dependencies = [...item.dependencies];
    this.editorCreatedAt = item.createdAt;
    this.editorKey = item.key;
    this.editorAttachments = [...item.attachments];
    this.submitted = false;
  }

  private readInputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
      ? target.value
      : "";
  }
}
