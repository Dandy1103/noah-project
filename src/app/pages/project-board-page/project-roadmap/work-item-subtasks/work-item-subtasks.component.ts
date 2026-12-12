import {
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from "@angular/core";
import {
  NoahButtonComponent,
  NoahDatePickerComponent,
  NoahInputComponent,
  NoahSelectComponent,
  type NoahSelectOption,
} from "@dandy1103/ui";
import type { WorkItem } from "../../../../core/project-workspace.model";

type SubtaskDraft = { title: string; assignee: string; dueDate: string };

export type WorkItemSubtaskAction =
  | ({ kind: "add"; workItemId: string } & SubtaskDraft)
  | ({ kind: "edit"; workItemId: string; index: number } & SubtaskDraft)
  | { kind: "toggle"; workItemId: string; index: number; done: boolean };

@Component({
  selector: "app-work-item-subtasks",
  standalone: true,
  imports: [
    NoahButtonComponent,
    NoahDatePickerComponent,
    NoahInputComponent,
    NoahSelectComponent,
  ],
  templateUrl: "./work-item-subtasks.component.html",
  host: { class: "u-block" },
})
export class WorkItemSubtasksComponent {
  readonly item = input.required<WorkItem>();
  readonly assignableMemberOptions =
    input.required<readonly NoahSelectOption[]>();
  readonly formatDueDate = input.required<(value: string) => string>();
  readonly subtaskAction = output<WorkItemSubtaskAction>();

  private readonly workItemId = computed(() => this.item().id);
  readonly editorSubtasks = computed(() => this.item().subtasks ?? []);
  readonly subtaskDraftOpen = this.stateForCard(false);
  readonly subtaskDraft = this.stateForCard("");
  readonly subtaskAssigneeDraft = this.stateForCard("");
  readonly subtaskDueDateDraft = this.stateForCard("");
  readonly editingSubtaskIndex = this.stateForCard<number | null>(null);
  readonly editingSubtaskTitle = this.stateForCard("");
  readonly editingSubtaskAssignee = this.stateForCard("");
  readonly editingSubtaskDueDate = this.stateForCard("");

  private stateForCard<T>(initial: T) {
    return linkedSignal({
      source: this.workItemId,
      computation: () => initial,
    });
  }

  dueDateLabel(value: string): string {
    return this.formatDueDate()(value);
  }

  toggleEditorSubtask(subtaskIndex: number, event: Event): void {
    const target = event.target;
    const done = target instanceof HTMLInputElement ? target.checked : false;
    this.subtaskAction.emit({
      kind: "toggle",
      workItemId: this.workItemId(),
      index: subtaskIndex,
      done,
    });
  }

  beginSubtaskDraft(): void {
    this.editingSubtaskIndex.set(null);
    this.subtaskDraftOpen.set(true);
    this.subtaskDraft.set("");
    this.subtaskAssigneeDraft.set("");
    this.subtaskDueDateDraft.set("");
  }

  cancelSubtaskDraft(): void {
    this.subtaskDraftOpen.set(false);
    this.subtaskDraft.set("");
    this.subtaskAssigneeDraft.set("");
    this.subtaskDueDateDraft.set("");
  }

  updateSubtaskDraft(event: Event): void {
    this.subtaskDraft.set(this.readInputValue(event));
  }

  submitSubtaskDraft(): void {
    const title = this.subtaskDraft().trim();
    if (!title) return;
    this.subtaskAction.emit({
      kind: "add",
      workItemId: this.workItemId(),
      title,
      assignee: this.subtaskAssigneeDraft(),
      dueDate: this.subtaskDueDateDraft(),
    });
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
    this.editingSubtaskTitle.set("");
    this.editingSubtaskAssignee.set("");
    this.editingSubtaskDueDate.set("");
  }

  updateEditingSubtaskTitle(event: Event): void {
    this.editingSubtaskTitle.set(this.readInputValue(event));
  }

  submitSubtaskEdit(): void {
    const index = this.editingSubtaskIndex();
    const title = this.editingSubtaskTitle().trim();
    if (index === null || !title) return;
    this.subtaskAction.emit({
      kind: "edit",
      workItemId: this.workItemId(),
      index,
      title,
      assignee: this.editingSubtaskAssignee(),
      dueDate: this.editingSubtaskDueDate(),
    });
    this.cancelSubtaskEdit();
  }

  private readInputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
      ? target.value
      : "";
  }
}
