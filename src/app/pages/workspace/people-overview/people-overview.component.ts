import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { ProjectMember } from '../project-workspace.model';
import { ProjectWorkspaceStore } from '../project-workspace.store';

@Component({
  selector: 'app-people-overview',
  standalone: true,
  templateUrl: './people-overview.component.html',
  host: { class: 'u-block' },
})
export class PeopleOverviewComponent {
  readonly store = inject(ProjectWorkspaceStore);
  private readonly router = inject(Router);
  readonly selectedMemberId = signal<string | null>(null);
  readonly selectedMember = computed(() =>
    this.store.members.find((member) => member.id === this.selectedMemberId()) ?? null,
  );

  selectMember(memberId: string): void {
    this.selectedMemberId.set(this.selectedMemberId() === memberId ? null : memberId);
  }

  openProject(projectId: string): void {
    this.store.selectProject(projectId);
    void this.router.navigate(['/project/projects', projectId, 'board']);
  }

  total(member: ProjectMember): number {
    return this.store.memberAllocationTotal(member);
  }

  loadLabel(member: ProjectMember): string {
    const total = this.total(member);
    if (total === 0) return '未分配';
    if (total > 100) return '超載';
    if (total >= 85) return '接近滿載';
    return '可分配';
  }

  loadTone(member: ProjectMember): 'neutral' | 'info' | 'warning' | 'danger' {
    const total = this.total(member);
    if (total === 0) return 'neutral';
    if (total > 100) return 'danger';
    if (total >= 85) return 'warning';
    return 'info';
  }
}
