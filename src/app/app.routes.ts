import { Routes } from "@angular/router";
import { ComingSoonComponent } from "./pages/coming-soon/coming-soon.component";
import { WorkspaceComponent } from "./components/workspace-layout/workspace.component";
import {
  redirectToDefaultProject,
  requireProjectAccess,
} from "./core/project-navigation.guard";
import { createSessionCheck } from "@dandy1103/common";
import { MyWorkComponent } from "./components/workspace-layout/my-work/my-work.component";
import { MyProjectsComponent } from "./pages/my-projects/my-projects.component";
import { ProjectBoardPageComponent } from "./pages/project-board-page/project-board-page.component";

const requireSession = createSessionCheck();

export const remoteRoutes: Routes = [
  {
    path: "",
    component: WorkspaceComponent,
    canActivate: [requireSession],
    children: [
      {
        path: "",
        pathMatch: "full",
        canActivate: [redirectToDefaultProject],
        component: ComingSoonComponent,
      },
      {
        path: "overview",
        component: ComingSoonComponent,
        data: { featureTitle: "總覽" },
      },
      { path: "my-projects", component: MyProjectsComponent },
      { path: "my-tasks", component: MyWorkComponent },
      {
        path: "resources",
        component: ComingSoonComponent,
        data: { featureTitle: "人力總覽" },
      },
      {
        path: "projects/:projectSlug/board",
        component: ProjectBoardPageComponent,
        canActivate: [requireProjectAccess],
      },
      {
        path: "projects/:projectSlug/roadmap",
        redirectTo: "projects/:projectSlug/board",
      },
      { path: "mywork", redirectTo: "my-tasks" },
      { path: "people", redirectTo: "resources" },
      { path: "projects", pathMatch: "full", redirectTo: "my-projects" },
    ],
  },
  { path: "**", redirectTo: "" },
];
