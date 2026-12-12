import { Component, DestroyRef, inject } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { ProjectRoadmapComponent } from "./project-roadmap/project-roadmap.component";
import { ProjectWorkspaceStore } from "../../core/project-workspace.store";

@Component({
  selector: "app-project-board-page",
  standalone: true,
  imports: [ProjectRoadmapComponent],
  templateUrl: "./project-board-page.component.html",
  host: { class: "u-block" },
})
export class ProjectBoardPageComponent {
  readonly store = inject(ProjectWorkspaceStore);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const project = this.store.projectBySlug(
          params.get("projectSlug") ?? "",
        );
        if (project) this.store.selectProject(project.id);
      });
  }
}
