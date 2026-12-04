import { Component, computed, inject, input, signal } from '@angular/core';
import {
  NoahButtonComponent,
  NoahDialogComponent,
  NoahInputComponent,
  NoahSegmentedControlComponent,
  NoahSelectComponent,
  type NoahSelectOption,
} from '@dandy1103/ui';
import type { BoardGroup, BoardGroupBy, WorkItem, WorkStatus } from '../project-workspace.model';
import { ProjectWorkspaceStore } from '../project-workspace.store';

@Component({
  selector: 'app-work-board',
  standalone: true,
  imports: [
    NoahButtonComponent,
    NoahDialogComponent,
    NoahInputComponent,
    NoahSegmentedControlComponent,
    NoahSelectComponent,
  ],
  templateUrl: './work-board.component.html',
  host: { class: 'u-block' },
})
export class WorkBoardComponent {
  private readonly store = inject(ProjectWorkspaceStore);
  private draggedWorkItemId: string | null = null;

  readonly projectId = input.required<string>();
  readonly sprintId = input.required<string>();
  readonly groupBy = signal<BoardGroupBy>('waterway');
  readonly waterwayDialogOpen = signal(false);
  readonly workItemDialogOpen = signal(false);
  readonly creatingGroupLabel = signal('');
  waterwayName = '';
  waterwaySubmitted = false;
  workItemName = '';
  workItemSubmitted = false;
  private creatingGroupValue = '';
  readonly groupOptions: readonly NoahSelectOption[] = [
    { value: 'waterway', label: '依水道' },
    { value: 'status', label: '依狀態' },
    { value: 'epic', label: '依工作分類' },
    { value: 'assignee', label: '依處理人' },
  ];
  readonly statusOptions: readonly NoahSelectOption[] = [
    { value: 'todo', label: '待處理' },
    { value: 'doing', label: '進行中' },
    { value: 'done', label: '已完成' },
  ];

  readonly visibleItems = computed(() => this.store.workItems().filter((item) =>
    item.projectId === this.projectId() && item.sprintId === this.sprintId(),
  ));
  readonly groups = computed<BoardGroup[]>(() => this.createGroups(this.visibleItems(), this.groupBy()));
  readonly projectSprints = computed(() => this.store.sprints()
    .filter((sprint) => sprint.projectId === this.projectId()));
  readonly currentSprint = computed(() => this.projectSprints()
    .find((sprint) => sprint.id === this.sprintId()));
  readonly isBacklog = computed(() => this.currentSprint()?.kind === 'backlog');
  readonly sprintMetaLabel = computed(() => {
    const sprint = this.currentSprint();
    if (!sprint || sprint.kind === 'backlog') return '未排程工作';
    if (this.store.sprintPhase(sprint) === 'active') {
      return `${this.store.sprintRange(sprint)} · 剩 ${this.store.sprintDaysRemaining(sprint)} 天`;
    }
    return this.store.sprintMeta(sprint);
  });
  readonly sprintOptions = computed<readonly NoahSelectOption[]>(() => this.projectSprints()
    .filter((sprint) => sprint.kind === 'sprint')
    .map((sprint) => ({ value: sprint.id, label: `${sprint.name}｜${this.store.sprintRange(sprint)}` })));
  readonly backlogSprint = computed(() => this.projectSprints()
    .find((sprint) => sprint.kind === 'backlog'));
  readonly backlogCount = computed(() => {
    const backlog = this.backlogSprint();
    if (!backlog) return 0;
    return this.store.workItems().filter((item) =>
      item.projectId === this.projectId() && item.sprintId === backlog.id).length;
  });

  get waterwayNameError(): string {
    return this.waterwaySubmitted && !this.waterwayName.trim() ? '請輸入水道名稱' : '';
  }

  get workItemNameError(): string {
    return this.workItemSubmitted && !this.workItemName.trim() ? '請輸入工作單名稱' : '';
  }

  changeGroupBy(value: string): void {
    if (value === 'waterway' || value === 'status' || value === 'epic' || value === 'assignee') this.groupBy.set(value);
  }

  selectSprint(sprintId: string): void {
    this.store.selectSprint(sprintId);
  }

  selectBacklog(): void {
    const backlog = this.backlogSprint();
    if (backlog) this.store.selectSprint(backlog.id);
  }

  openWaterwayDialog(): void {
    this.waterwayDialogOpen.set(true);
  }

  closeWaterwayDialog(): void {
    this.waterwayDialogOpen.set(false);
    this.waterwayName = '';
    this.waterwaySubmitted = false;
  }

  updateWaterwayName(event: Event): void {
    this.waterwayName = this.readInputValue(event);
  }

  submitWaterway(event: Event): void {
    event.preventDefault();
    this.waterwaySubmitted = true;
    if (this.waterwayNameError) return;
    this.store.createWaterway(this.projectId(), this.sprintId(), this.waterwayName);
    this.closeWaterwayDialog();
  }

  openCreateWorkItem(groupValue: string, groupLabel: string): void {
    this.creatingGroupValue = groupValue;
    this.creatingGroupLabel.set(groupLabel);
    this.workItemName = '';
    this.workItemSubmitted = false;
    this.workItemDialogOpen.set(true);
  }

  closeCreateWorkItem(): void {
    this.workItemDialogOpen.set(false);
    this.creatingGroupValue = '';
    this.creatingGroupLabel.set('');
    this.workItemName = '';
    this.workItemSubmitted = false;
  }

  updateWorkItemName(event: Event): void {
    this.workItemName = this.readInputValue(event);
  }

  submitWorkItem(event: Event): void {
    event.preventDefault();
    this.workItemSubmitted = true;
    if (this.workItemNameError) return;

    const groupBy = this.groupBy();
    const groupValue = this.creatingGroupValue;
    this.store.createWorkItem({
      name: this.workItemName,
      projectId: this.projectId(),
      sprintId: this.sprintId(),
      waterwayId: groupBy === 'waterway' ? groupValue : this.firstWaterwayId(),
      epic: groupBy === 'epic' ? groupValue : '未分類',
      status: groupBy === 'status' ? groupValue as WorkStatus : 'todo',
      assignees: groupBy === 'assignee' && groupValue !== '未指派' ? [groupValue] : [],
    });
    this.closeCreateWorkItem();
  }

  startDragging(event: DragEvent, workItemId: string): void {
    this.draggedWorkItemId = workItemId;
    event.dataTransfer?.setData('text/plain', workItemId);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  allowDrop(event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  }

  dropWorkItem(event: DragEvent, targetValue: string): void {
    event.preventDefault();
    const workItemId = event.dataTransfer?.getData('text/plain') || this.draggedWorkItemId;
    if (!workItemId) return;
    this.store.moveWorkItem(workItemId, this.groupBy(), targetValue);
    this.draggedWorkItemId = null;
  }

  changeWorkItemStatus(workItemId: string, status: string): void {
    this.store.updateWorkItemStatus(workItemId, status);
  }

  openWorkItem(workItemId: string): void {
    this.store.openWorkItem(workItemId);
  }

  statusLabel(status: WorkStatus): string {
    return this.statusOptions.find((option) => option.value === status)?.label ?? status;
  }

  statusTone(status: WorkStatus): 'neutral' | 'info' | 'success' {
    if (status === 'doing') return 'info';
    if (status === 'done') return 'success';
    return 'neutral';
  }

  private createGroups(items: WorkItem[], groupBy: BoardGroupBy): BoardGroup[] {
    const values = groupBy === 'waterway'
      ? this.store.waterwaysForSprint(this.sprintId())
          .map((waterway) => ({ value: waterway.id, label: waterway.name }))
      : groupBy === 'status'
        ? this.statusOptions
        : groupBy === 'epic'
          ? this.uniqueOptions(items.map((item) => item.epic))
          : this.uniqueOptions([
              ...items.flatMap((item) => item.assignees),
              ...items.some((item) => item.assignees.length === 0) ? ['未指派'] : [],
            ]);
    return values.map((option) => ({
      value: option.value,
      label: option.label,
      items: items.filter((item) => this.matchesGroup(item, groupBy, option.value)),
    }));
  }

  private firstWaterwayId(): string {
    return this.store.waterwaysForSprint(this.sprintId())[0]?.id ?? '';
  }

  private matchesGroup(item: WorkItem, groupBy: BoardGroupBy, value: string): boolean {
    if (groupBy === 'waterway') return item.waterwayId === value;
    if (groupBy === 'status') return item.status === value;
    if (groupBy === 'epic') return item.epic === value;
    if (value === '未指派') return item.assignees.length === 0;
    return item.assignees.includes(value);
  }

  private uniqueOptions(values: string[]): NoahSelectOption[] {
    return [...new Set(values)].map((value) => ({ value, label: value }));
  }

  private readInputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement ? target.value : '';
  }
}
