import { Component, EventEmitter, Input, Output, inject } from "@angular/core";
import {
  NoahButtonComponent,
  NoahDialogComponent,
  NoahSelectComponent,
  type NoahSelectOption,
} from "@dandy1103/ui";
import { ProjectWorkspaceStore } from "../../../core/project-workspace.store";
import { WorkItem, WorkStatus } from "../../../core/project-workspace.model";

@Component({
  selector: "app-work-item-detail",
  standalone: true,
  imports: [NoahButtonComponent, NoahDialogComponent, NoahSelectComponent],
  templateUrl: "./work-item-detail.component.html",
})
export class WorkItemDetailComponent {
  readonly store = inject(ProjectWorkspaceStore);

  @Input({ required: true }) item!: WorkItem;
  @Output() readonly closed = new EventEmitter<void>();

  readonly statusOptions: readonly NoahSelectOption[] = [
    { value: "todo", label: "待處理" },
    { value: "doing", label: "進行中" },
    { value: "done", label: "已完成" },
  ];

  get sprintOptions(): readonly NoahSelectOption[] {
    return this.store
      .sprints()
      .filter((sprint) => sprint.projectId === this.item.projectId)
      .map((sprint) => ({
        value: sprint.id,
        label: `${sprint.name} · ${this.store.sprintMeta(sprint)}`,
      }));
  }

  get epicOptions(): readonly NoahSelectOption[] {
    const epics = this.store
      .workItems()
      .filter((workItem) => workItem.projectId === this.item.projectId)
      .map((workItem) => workItem.epic);
    return [...new Set(epics)].map((epic) => ({ value: epic, label: epic }));
  }

  get waterwayOptions(): readonly NoahSelectOption[] {
    return this.store
      .waterwaysForSprint(this.item.sprintId)
      .map((waterway) => ({ value: waterway.id, label: waterway.name }));
  }

  closeDetail(): void {
    this.closed.emit();
  }

  changeStatus(status: string): void {
    this.store.updateWorkItemStatus(this.item.id, status);
  }

  changeSprint(sprintId: string): void {
    this.store.updateWorkItemSprint(this.item.id, sprintId);
  }

  changeEpic(epic: string): void {
    this.store.updateWorkItemEpic(this.item.id, epic);
  }

  changeWaterway(waterwayId: string): void {
    this.store.updateWorkItemWaterway(this.item.id, waterwayId);
  }

  statusLabel(status: WorkStatus): string {
    return (
      this.statusOptions.find((option) => option.value === status)?.label ??
      status
    );
  }
}
