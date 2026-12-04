import { Routes } from '@angular/router';
import { ComingSoonComponent } from './pages/workspace/coming-soon/coming-soon.component';
import { MyProjectsComponent } from './pages/workspace/my-projects/my-projects.component';
import { MyWorkComponent } from './pages/workspace/my-work/my-work.component';
import { ProjectBoardPageComponent } from './pages/workspace/project-board-page/project-board-page.component';
import { WorkspaceComponent } from './pages/workspace/workspace.component';
import { redirectToDefaultProject, requireProjectAccess } from './project-navigation.guard';
import { requireSession } from './require-session';

export const routes: Routes = [
  {
    path: '',
    component: WorkspaceComponent,
    canActivate: [requireSession],
    children: [
      { path: '', pathMatch: 'full', canActivate: [redirectToDefaultProject], component: ComingSoonComponent },
      { path: 'overview', component: ComingSoonComponent, data: { featureTitle: '總覽' } },
      { path: 'my-projects', component: MyProjectsComponent },
      { path: 'my-tasks', component: MyWorkComponent },
      { path: 'resources', component: ComingSoonComponent, data: { featureTitle: '人力總覽' } },
      { path: 'projects/:projectSlug/board', component: ProjectBoardPageComponent, canActivate: [requireProjectAccess] },
      { path: 'projects/:projectSlug/roadmap', redirectTo: 'projects/:projectSlug/board' },
      { path: 'mywork', redirectTo: 'my-tasks' },
      { path: 'people', redirectTo: 'resources' },
      { path: 'projects', pathMatch: 'full', redirectTo: 'my-projects' },
    ],
  },
  { path: '**', redirectTo: '' },
];
