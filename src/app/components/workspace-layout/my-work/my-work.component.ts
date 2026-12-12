import { Component, computed, inject, signal } from "@angular/core";
import { NoahSelectComponent, type NoahSelectOption } from "@dandy1103/ui";
import { ProjectNavigationApiService } from "../../../core/project-api.service";
import { ProjectWorkspaceStore } from "../../../core/project-workspace.store";
import {
  MyWorkItem,
  SprintPhase,
  WorkStatus,
} from "../../../core/project-workspace.model";

interface MyWorkGroup {
  key: string;
  title: string;
  meta: string;
  phase: SprintPhase;
  startDate: string;
  items: MyWorkItem[];
}

@Component({
  selector: "app-my-work",
  standalone: true,
  imports: [NoahSelectComponent],
  templateUrl: "./my-work.component.html",
  host: { class: "u-block" },
})
export class MyWorkComponent {
  readonly store = inject(ProjectWorkspaceStore);
  private readonly api = inject(ProjectNavigationApiService);
  readonly projectFilter = signal("all");
  readonly items = signal<readonly MyWorkItem[]>([]);
  readonly loading = signal(true);
  readonly error = signal("");
  readonly projectOptions = computed<readonly NoahSelectOption[]>(() => [
    { value: "all", label: "所有專案" },
    ...this.store
      .projects()
      .map((project) => ({ value: project.id, label: project.name })),
  ]);
  readonly visibleItems = computed(() =>
    this.items().filter(
      (item) =>
        this.projectFilter() === "all" ||
        item.projectId === this.projectFilter(),
    ),
  );
  readonly groups = computed<MyWorkGroup[]>(() => {
    const itemsBySprint = new Map<string, MyWorkItem[]>();
    for (const item of this.visibleItems()) {
      const key = `${item.projectId}:${item.sprintId}`;
      const items = itemsBySprint.get(key) ?? [];
      items.push(item);
      itemsBySprint.set(key, items);
    }

    const phaseOrder: Record<SprintPhase, number> = {
      active: 0,
      planned: 1,
      closed: 2,
      backlog: 3,
    };
    return [...itemsBySprint.values()]
      .map((items): MyWorkGroup => {
        const first = items[0];
        const phase = this.sprintPhase(first);
        return {
          key: `${first.projectId}:${first.sprintId}`,
          title: `${first.projectName} · ${first.sprintName || "未排程"}`,
          meta: this.sprintMeta(first, phase),
          phase,
          startDate: first.sprintStartDate,
          items,
        };
      })
      .sort(
        (a, b) =>
          phaseOrder[a.phase] - phaseOrder[b.phase] ||
          a.startDate.localeCompare(b.startDate),
      );
  });

  constructor() {
    void this.load();
  }

  changeProjectFilter(projectId: string): void {
    this.projectFilter.set(projectId);
  }

  openWorkItem(item: MyWorkItem): void {
    void this.store.openProjectWorkItem(item.projectId, item.id);
  }

  isOverdue(item: MyWorkItem): boolean {
    const today = this.today();
    return !!item.dueDate && item.status !== "done" && item.dueDate < today;
  }

  statusLabel(status: WorkStatus): string {
    if (status === "doing") return "進行中";
    if (status === "done") return "已完成";
    return "待處理";
  }

  statusTone(status: WorkStatus): "neutral" | "info" | "success" {
    if (status === "doing") return "info";
    if (status === "done") return "success";
    return "neutral";
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set("");
    try {
      this.items.set(await this.api.loadMyWorkItems("all"));
    } catch {
      this.error.set("我的工作單暫時無法讀取，請稍後重試。");
    } finally {
      this.loading.set(false);
    }
  }

  private sprintPhase(item: MyWorkItem): SprintPhase {
    if (item.sprintKind === "backlog") return "backlog";
    if (!item.sprintStartDate || !item.sprintEndDate) return "planned";
    const today = this.today();
    if (today < item.sprintStartDate) return "planned";
    if (today > item.sprintEndDate) return "closed";
    return "active";
  }

  private sprintMeta(item: MyWorkItem, phase: SprintPhase): string {
    if (phase === "backlog") return "未排程";
    const range =
      item.sprintStartDate && item.sprintEndDate
        ? `${this.shortDate(item.sprintStartDate)}–${this.shortDate(item.sprintEndDate)}`
        : "未排程";
    return `${range} · ${this.phaseLabel(phase)}`;
  }

  private phaseLabel(phase: SprintPhase): string {
    if (phase === "planned") return "未開始";
    if (phase === "active") return "進行中";
    if (phase === "closed") return "已結束";
    return "未排程";
  }

  private shortDate(isoDate: string): string {
    return isoDate.slice(5).replace("-", "/");
  }

  private today(): string {
    const now = new Date();
    const month = `${now.getMonth() + 1}`.padStart(2, "0");
    const day = `${now.getDate()}`.padStart(2, "0");
    return `${now.getFullYear()}-${month}-${day}`;
  }
}
