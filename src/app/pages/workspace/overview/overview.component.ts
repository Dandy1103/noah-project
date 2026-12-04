import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NoahButtonComponent } from '@dandy1103/ui';
import { CreateProjectDialogComponent } from '../create-project-dialog/create-project-dialog.component';
import type { CreateProjectDraft } from '../project-workspace.model';
import { ProjectWorkspaceStore } from '../project-workspace.store';

@Component({
  selector: 'app-overview',
  standalone: true,
  imports: [CreateProjectDialogComponent, NoahButtonComponent],
  templateUrl: './overview.component.html',
  host: { class: 'u-block' },
})
export class OverviewComponent {
  readonly store = inject(ProjectWorkspaceStore);
  private readonly router = inject(Router);
  readonly createProjectOpen = signal(false);

  readonly currentSprint = computed(() => this.store.sprintById(this.store.currentSprintId()));
  readonly currentSprintMeta = computed(() => {
    const sprint = this.currentSprint();
    return sprint ? this.store.sprintMeta(sprint) : '';
  });
  readonly currentSprintWorkCount = computed(() => this.store.workItems().filter((item) =>
    item.projectId === this.store.currentProjectId() && item.sprintId === this.store.currentSprintId(),
  ).length);

  openProject(projectId: string): void {
    this.store.selectProject(projectId);
    void this.router.navigate(['/project/projects', projectId, 'board']);
  }

  openCreateProject(): void {
    this.createProjectOpen.set(true);
  }

  closeCreateProject(): void {
    this.createProjectOpen.set(false);
  }

  createProject(draft: CreateProjectDraft): void {
    const project = this.store.createProject(draft);
    this.createProjectOpen.set(false);
    void this.router.navigate(['/project/projects', project.id, 'board']);
  }

  projectMemberCount(projectId: string): number {
    return this.store.members.filter((member) => member.allocations.some((allocation) => allocation.projectId === projectId)).length;
  }

  projectAllocation(projectId: string): number {
    return this.store.members.reduce((total, member) => {
      const allocation = member.allocations.find((item) => item.projectId === projectId);
      return total + (allocation?.percentage ?? 0);
    }, 0);
  }
}
