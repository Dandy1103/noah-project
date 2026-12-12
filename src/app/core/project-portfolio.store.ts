import { HttpErrorResponse } from "@angular/common/http";
import { Injectable, computed, inject, signal } from "@angular/core";
import type { CreateProjectDraft } from "./project-workspace.model";
import { ProjectNavigationApiService } from "./project-api.service";
import type { ProjectMemberOption } from "./project-api.service";
import type {
  CreatedProject,
  ProjectListFilter,
  ProjectListSort,
  ProjectListView,
  ProjectPortfolioItem,
  ProjectPortfolioResponse,
  ProjectPortfolioSummary,
} from "./project-portfolio.model";

@Injectable({ providedIn: "root" })
export class ProjectPortfolioStore {
  private readonly api = inject(ProjectNavigationApiService);
  private requestSequence = 0;
  private allProjectsLoaded = false;

  readonly summary = signal<ProjectPortfolioSummary>(emptySummary());
  readonly items = signal<readonly ProjectPortfolioItem[]>([]);
  readonly allProjects = signal<readonly ProjectPortfolioItem[]>([]);
  readonly memberOptions = signal<readonly ProjectMemberOption[]>([]);
  readonly status = signal<ProjectListFilter>("ACTIVE");
  readonly keyword = signal("");
  readonly sortBy = signal<ProjectListSort>("PINNED");
  readonly view = signal<ProjectListView>("GRID");
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal("");
  readonly activeNavigationProjects = computed(() =>
    this.sortProjects(
      this.allProjects().filter(
        (project) =>
          project.status === "ACTIVE" && project.membershipStatus === "ACTIVE",
      ),
      "PINNED",
    ),
  );

  async loadMyProjects(): Promise<void> {
    const requestId = ++this.requestSequence;
    this.loading.set(true);
    this.error.set("");
    try {
      const [response, memberOptions] = await Promise.all([
        this.api.loadMyProjects(
          this.status(),
          this.keyword().trim(),
          this.sortBy(),
        ),
        this.api.loadAvailableMembers(),
      ]);
      if (requestId !== this.requestSequence) return;
      this.summary.set(response.summary);
      this.items.set(response.items);
      this.memberOptions.set(memberOptions);
      await this.loadAllProjectsForNavigation();
    } catch {
      if (requestId !== this.requestSequence) return;
      this.error.set("專案資料暫時無法讀取，請稍後重試。");
      this.items.set([]);
    } finally {
      if (requestId === this.requestSequence) this.loading.set(false);
    }
  }

  async ensureAllProjectsLoaded(): Promise<void> {
    if (this.allProjectsLoaded) return;
    await this.loadAllProjectsForNavigation();
  }

  projectBySlug(projectSlug: string): ProjectPortfolioItem | undefined {
    return this.allProjects().find((project) => project.slug === projectSlug);
  }

  setStatus(status: ProjectListFilter): void {
    this.status.set(status);
    void this.loadMyProjects();
  }

  setKeyword(keyword: string): void {
    this.keyword.set(keyword);
    void this.loadMyProjects();
  }

  setSort(sortBy: ProjectListSort): void {
    this.sortBy.set(sortBy);
    void this.loadMyProjects();
  }

  setView(view: ProjectListView): void {
    this.view.set(view);
  }

  async toggleProjectPin(project: ProjectPortfolioItem): Promise<void> {
    const isPinned = !project.isPinned;
    this.updateLocalProject(project.id, { isPinned });
    try {
      await this.api.updateProjectPin(project.id, isPinned);
    } catch {
      this.updateLocalProject(project.id, { isPinned: project.isPinned });
      this.error.set("置頂狀態更新失敗，請稍後再試。");
    }
    this.applyCurrentQuery();
    this.notifyNavigationChanged();
  }

  async createProject(draft: CreateProjectDraft): Promise<CreatedProject> {
    if (this.allProjects().some((project) => project.slug === draft.slug)) {
      throw new Error("slug-conflict");
    }
    this.saving.set(true);
    try {
      let created: CreatedProject;
      try {
        created = await this.api.createProject(draft);
      } catch (error) {
        if (error instanceof HttpErrorResponse && error.status === 409)
          throw new Error("slug-conflict");
        throw error;
      }
      this.allProjectsLoaded = false;
      await this.loadMyProjects();
      return created;
    } finally {
      this.saving.set(false);
    }
  }

  notifyNavigationChanged(): void {
    window.dispatchEvent(
      new CustomEvent("noah-project-navigation-changed", {
        detail: this.activeNavigationProjects().map((project) => ({
          id: project.id,
          slug: project.slug,
          name: project.name,
          isPinned: project.isPinned,
          status: "ACTIVE" as const,
        })),
      }),
    );
  }

  private async loadAllProjectsForNavigation(): Promise<void> {
    try {
      const response = await this.api.loadMyProjects("ALL", "", "PINNED");
      this.allProjects.set(response.items);
    } catch {
      this.allProjects.set([]);
      this.error.set("完整專案清單暫時無法讀取。");
    }
    this.allProjectsLoaded = true;
    this.notifyNavigationChanged();
  }

  private applyCurrentQuery(): void {
    const keyword = this.keyword().trim().toLocaleLowerCase("zh-Hant");
    const status = this.status();
    const filtered = this.allProjects().filter((project) => {
      const statusMatches =
        status === "ALL" ||
        (status === "ACTIVE" &&
          project.status === "ACTIVE" &&
          project.membershipStatus === "ACTIVE") ||
        (status === "ARCHIVED" &&
          (project.status === "ARCHIVED" ||
            project.membershipStatus === "LEFT"));
      const keywordMatches =
        !keyword ||
        project.name.toLocaleLowerCase("zh-Hant").includes(keyword) ||
        project.slug.toLocaleLowerCase("zh-Hant").includes(keyword);
      return statusMatches && keywordMatches;
    });
    this.items.set(this.sortProjects(filtered, this.sortBy()));
  }

  private sortProjects(
    projects: readonly ProjectPortfolioItem[],
    sortBy: ProjectListSort,
  ): ProjectPortfolioItem[] {
    return [...projects].sort((a, b) => {
      if (sortBy === "PINNED")
        return (
          Number(b.isPinned) - Number(a.isPinned) ||
          b.updatedAt.localeCompare(a.updatedAt)
        );
      if (sortBy === "UPDATED") return b.updatedAt.localeCompare(a.updatedAt);
      if (sortBy === "DURATION") return b.durationDays - a.durationDays;
      return b.taskStats.total - a.taskStats.total;
    });
  }

  private updateLocalProject(
    projectId: string,
    changes: Partial<ProjectPortfolioItem>,
  ): void {
    const update = (project: ProjectPortfolioItem) =>
      project.id === projectId ? { ...project, ...changes } : project;
    this.allProjects.update((projects) => projects.map(update));
    this.items.update((projects) => projects.map(update));
  }
}

function emptySummary(): ProjectPortfolioSummary {
  return {
    activeCount: 0,
    archivedCount: 0,
    myTotalPendingTasks: 0,
    longestProject: null,
  };
}
