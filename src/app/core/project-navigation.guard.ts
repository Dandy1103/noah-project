import { inject } from "@angular/core";
import { ActivatedRouteSnapshot, CanActivateFn, Router } from "@angular/router";
import { ProjectWorkspaceStore } from "./project-workspace.store";
import { ProjectPortfolioStore } from "./project-portfolio.store";

export const redirectToDefaultProject: CanActivateFn = async () => {
  const store = inject(ProjectWorkspaceStore);
  const router = inject(Router);
  await store.loadProjectNavigation();
  const firstProject = store.projects()[0];
  return router.createUrlTree(
    firstProject
      ? ["/project/projects", firstProject.slug, "board"]
      : ["/project/my-projects"],
  );
};

export const requireProjectAccess: CanActivateFn = async (
  route: ActivatedRouteSnapshot,
) => {
  const store = inject(ProjectWorkspaceStore);
  const portfolio = inject(ProjectPortfolioStore);
  const router = inject(Router);
  await store.loadProjectNavigation();
  const projectSlug = route.paramMap.get("projectSlug") ?? "";
  if (store.projectBySlug(projectSlug)) return true;
  await portfolio.ensureAllProjectsLoaded();
  const historicalProject = portfolio.projectBySlug(projectSlug);
  if (historicalProject) {
    store.upsertPortfolioProject(historicalProject);
    return true;
  }
  const firstProject = store.projects()[0];
  return router.createUrlTree(
    firstProject
      ? ["/project/projects", firstProject.slug, "board"]
      : ["/project/my-projects"],
  );
};
