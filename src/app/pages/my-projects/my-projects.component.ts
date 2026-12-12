import { ToastService } from "@dandy1103/common";
import { Component, inject, signal } from "@angular/core";
import { Router } from "@angular/router";
import {
  NoahButtonComponent,
  NoahInputComponent,
  NoahSelectComponent,
  NoahTableComponent,
  NoahTableHeaderComponent,
  type NoahSelectOption,
  type NoahTableHeader,
} from "@dandy1103/ui";

import type { CreateProjectDraft } from "../../core/project-workspace.model";
import { ProjectWorkspaceStore } from "../../core/project-workspace.store";
import { CreateProjectDialogComponent } from "./create-project-dialog/create-project-dialog.component";
import { ProjectPortfolioStore } from "../../core/project-portfolio.store";
import {
  ProjectListFilter,
  ProjectListSort,
  ProjectPortfolioItem,
} from "../../core/project-portfolio.model";

@Component({
  selector: "app-my-projects",
  standalone: true,
  imports: [
    CreateProjectDialogComponent,
    NoahButtonComponent,
    NoahInputComponent,
    NoahSelectComponent,
    NoahTableComponent,
    NoahTableHeaderComponent,
  ],
  templateUrl: "./my-projects.component.html",
  host: { class: "u-block" },
})
export class MyProjectsComponent {
  private readonly toast = inject(ToastService);
  readonly portfolio = inject(ProjectPortfolioStore);
  private readonly workspace = inject(ProjectWorkspaceStore);
  private readonly router = inject(Router);

  readonly createProjectOpen = signal(false);
  readonly createProjectError = signal("");
  readonly sortOptions: readonly NoahSelectOption[] = [
    { value: "PINNED", label: "置頂優先" },
    { value: "UPDATED", label: "最近更新" },
    { value: "DURATION", label: "參與時間最久" },
    { value: "TASKS", label: "任務最多" },
  ];
  readonly tableHeaders: NoahTableHeader[] = [
    "專案",
    "狀態／角色",
    "參與時間",
    "任務進度",
    "我的待辦",
    "置頂",
  ];

  constructor() {
    void this.open();
  }

  setStatus(status: ProjectListFilter): void {
    this.portfolio.setStatus(status);
  }

  updateKeyword(event: Event): void {
    const target = event.target;
    this.portfolio.setKeyword(
      target instanceof HTMLInputElement ? target.value : "",
    );
  }

  updateSort(sortBy: string): void {
    if (
      sortBy === "PINNED" ||
      sortBy === "UPDATED" ||
      sortBy === "DURATION" ||
      sortBy === "TASKS"
    ) {
      this.portfolio.setSort(sortBy as ProjectListSort);
    }
  }

  openProject(project: ProjectPortfolioItem): void {
    this.workspace.upsertPortfolioProject(project);
    void this.router.navigate(["/project/projects", project.slug, "board"]);
  }

  handleProjectKeydown(
    event: KeyboardEvent,
    project: ProjectPortfolioItem,
  ): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    this.openProject(project);
  }

  async toggleProjectPin(
    event: Event,
    project: ProjectPortfolioItem,
  ): Promise<void> {
    event.stopPropagation();
    await this.portfolio.toggleProjectPin(project);
    this.syncWorkspaceNavigation();
  }

  openCreateProject(): void {
    this.createProjectError.set("");
    this.createProjectOpen.set(true);
  }

  closeCreateProject(): void {
    this.createProjectError.set("");
    this.createProjectOpen.set(false);
  }

  async createProject(draft: CreateProjectDraft): Promise<void> {
    try {
      const created = await this.portfolio.createProject(draft);
      this.workspace.registerCreatedProject(created, draft);
      this.syncWorkspaceNavigation();
      this.createProjectOpen.set(false);
      this.toast.showSuccess(`已建立「${created.name}」專案`);
      void this.router.navigate(["/project/projects", created.slug, "board"]);
    } catch (error) {
      this.createProjectError.set(
        error instanceof Error && error.message === "slug-conflict"
          ? "此專案代號已被使用，請換一個 Slug。"
          : "建立專案失敗，請稍後再試。",
      );
    }
  }

  projectStatusLabel(project: ProjectPortfolioItem): string {
    if (project.membershipStatus === "LEFT") return "已退出";
    return project.status === "ARCHIVED" ? "已結案" : "進行中";
  }

  projectStatusTone(
    project: ProjectPortfolioItem,
  ): "success" | "neutral" | "warning" {
    if (project.membershipStatus === "LEFT") return "warning";
    return project.status === "ARCHIVED" ? "neutral" : "success";
  }

  participationLabel(project: ProjectPortfolioItem): string {
    const joinedAt = this.formatDate(project.joinedAt);
    if (project.status === "ACTIVE" && project.membershipStatus === "ACTIVE") {
      return `${joinedAt} 加入 · 已參與 ${project.durationDays} 天`;
    }
    const participationEnd = project.leftAt ?? project.updatedAt.slice(0, 10);
    return `${joinedAt} ～ ${this.formatDate(participationEnd)} · 共參與 ${project.durationDays} 天`;
  }

  taskProgressLabel(project: ProjectPortfolioItem): string {
    const stats = project.taskStats;
    return stats.total
      ? `${stats.completed}/${stats.total} · ${stats.completionRate}%`
      : "尚無任務";
  }

  private async open(): Promise<void> {
    await this.portfolio.loadMyProjects();
    this.syncWorkspaceNavigation();
  }

  private syncWorkspaceNavigation(): void {
    this.workspace.replaceProjectNavigation(
      this.portfolio.activeNavigationProjects().map((project) => ({
        id: project.id,
        slug: project.slug,
        name: project.name,
        isPinned: project.isPinned,
        status: "ACTIVE" as const,
      })),
    );
    this.portfolio.notifyNavigationChanged();
  }

  private formatDate(value: string | null): string {
    return value ? value.replaceAll("-", "/") : "—";
  }
}
