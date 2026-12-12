import { ToastService } from "@dandy1103/common";
import { Component, DestroyRef, computed, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router, RouterOutlet } from "@angular/router";
import {
  NoahButtonComponent,
  NoahPageHeadingComponent,
  type NoahBreadcrumb,
} from "@dandy1103/ui";
import { filter } from "rxjs";
import { ProjectWorkspaceStore } from "../../core/project-workspace.store";
import { WorkItemDetailComponent } from "./work-item-detail/work-item-detail.component";

@Component({
  selector: "app-workspace",
  standalone: true,
  imports: [
    NoahButtonComponent,
    NoahPageHeadingComponent,
    RouterOutlet,
    WorkItemDetailComponent,
  ],
  templateUrl: "./workspace.component.html",
  host: { class: "u-block" },
})
export class WorkspaceComponent {
  readonly store = inject(ProjectWorkspaceStore);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly currentUrl = signal(this.router.url);
  private readonly toast = inject(ToastService);

  readonly breadcrumbs = computed<readonly NoahBreadcrumb[]>(() => [
    { label: "首頁", href: "/portal" },
    { label: "專案管理", route: "/project" },
    { label: this.currentPageLabel() },
  ]);

  constructor() {
    this.store.boardFeedback$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((failure) => {
        const message =
          failure === "load-failed"
            ? "專案看板暫時無法讀取，請稍後重試。"
            : "看板變更儲存失敗，請重新整理後再試。";
        this.toast.showError(message);
      });
    void this.store.loadProjectNavigation();
    this.store.boardFeedback$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((feedback) => {
        switch (feedback) {
          case "load-failed":
            this.toast.showError("專案看板暫時無法讀取，請稍後重試。");
            break;
          case "save-failed":
            this.toast.showError("看板變更儲存失敗，請重新整理後再試。");
            break;
          case "overwrite-succeeded":
            this.toast.showSuccess("已使用目前版本覆蓋看板。");
            break;
          case "overwrite-failed":
            this.toast.showError("看板覆蓋失敗，請重新載入後再試。");
            break;
        }
      });
  }

  private currentPageLabel(): string {
    const path = this.currentUrl().split(/[?#]/, 1)[0];
    const projectMatch = path.match(/^\/project\/projects\/([^/]+)\/board$/);
    if (projectMatch) {
      const projectSlug = decodeURIComponent(projectMatch[1]);
      return this.store.projectBySlug(projectSlug)?.name ?? projectSlug;
    }
    if (path === "/project/overview") return "總覽";
    if (path === "/project/my-projects") return "我的專案";
    if (path === "/project/my-tasks") return "我的工作單";
    if (path === "/project/resources") return "人力總覽";
    return "專案管理";
  }
}
