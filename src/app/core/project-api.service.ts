import {
  HttpClient,
  HttpErrorResponse,
  HttpHeaders,
  HttpParams,
} from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  CreateProjectDraft,
  MyWorkItem,
  ProjectBoardSave,
  ProjectBoardSnapshot,
} from "./project-workspace.model";
import type {
  CreatedProject,
  ProjectListFilter,
  ProjectListSort,
  ProjectPortfolioResponse,
} from "./project-portfolio.model";

export class ProjectBoardConflictError extends Error {
  constructor() {
    super("專案看板已被其他人更新。");
  }
}

export interface ProjectNavigationItem {
  id: string;
  slug: string;
  name: string;
  isPinned: boolean;
  status: "ACTIVE" | "INACTIVE";
}

interface ProjectNavigationResponse {
  data: ProjectNavigationItem[];
}

interface AppsSessionResponse {
  csrfToken: string;
}

interface ApiResponse<T> {
  code: string;
  message: string;
  result: T | null;
}

interface EmployeeDirectoryResponse {
  accounts: {
    employeeNumber: string;
    displayName: string;
    jobTitle?: string;
  }[];
  hasMore: boolean;
  pageSize: number;
}

export interface ProjectMemberOption {
  value: string;
  label: string;
  description: string;
}

@Injectable({ providedIn: "root" })
export class ProjectNavigationApiService {
  private readonly http = inject(HttpClient);
  private csrfToken = "";

  async loadProjectNavigation(): Promise<readonly ProjectNavigationItem[]> {
    const response = await firstValueFrom(
      this.http.get<ProjectNavigationResponse>("/api/projects/my-nav"),
    );
    return response.data;
  }

  async loadMyProjects(
    status: ProjectListFilter,
    keyword: string,
    sortBy: ProjectListSort,
  ): Promise<ProjectPortfolioResponse> {
    const params = new HttpParams()
      .set("status", status)
      .set("keyword", keyword)
      .set("sortBy", sortBy);
    return firstValueFrom(
      this.http.get<ProjectPortfolioResponse>("/api/projects/my-list", {
        params,
      }),
    );
  }

  async updateProjectPin(projectId: string, isPinned: boolean): Promise<void> {
    const headers = await this.mutationHeaders();
    await firstValueFrom(
      this.http.patch(
        `/api/projects/${encodeURIComponent(projectId)}/pin`,
        { isPinned },
        { headers },
      ),
    );
  }

  async createProject(draft: CreateProjectDraft): Promise<CreatedProject> {
    const headers = await this.mutationHeaders();
    const response = await firstValueFrom(
      this.http.post<ApiResponse<CreatedProject>>("/api/projects", draft, {
        headers,
      }),
    );
    if (response.code !== "0" || !response.result) {
      throw new Error(response.message);
    }
    return response.result;
  }

  async loadProjectBoard(projectId: string): Promise<ProjectBoardSnapshot> {
    return firstValueFrom(
      this.http.get<ProjectBoardSnapshot>(
        `/api/projects/${encodeURIComponent(projectId)}/board`,
      ),
    );
  }

  async loadMyWorkItems(projectId: string): Promise<readonly MyWorkItem[]> {
    const params = new HttpParams().set("projectId", projectId);
    return firstValueFrom(
      this.http.get<readonly MyWorkItem[]>("/api/projects/my-work-items", {
        params,
      }),
    );
  }

  async saveProjectBoard(
    projectId: string,
    snapshot: ProjectBoardSave,
    force = false,
  ): Promise<ProjectBoardSnapshot> {
    const headers = await this.mutationHeaders();
    const params = force ? new HttpParams().set("force", "true") : undefined;
    try {
      return await firstValueFrom(
        this.http.put<ProjectBoardSnapshot>(
          `/api/projects/${encodeURIComponent(projectId)}/board`,
          snapshot,
          { headers, params },
        ),
      );
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 409) {
        throw new ProjectBoardConflictError();
      }
      throw error;
    }
  }

  patchWorkItemWorkflow(
    projectId: string,
    workItemId: string,
    boardVersion: number,
    from: string,
    to: string,
  ) {
    return this.patchWorkItemField(
      projectId,
      workItemId,
      boardVersion,
      "roadmapLaneId",
      from,
      to,
    );
  }

  async patchWorkItemField(
    projectId: string,
    workItemId: string,
    boardVersion: number,
    field:
      | "roadmapLaneId"
      | "status"
      | "name"
      | "description"
      | "assigneeIds"
      | "dueDate"
      | "tags"
      | "collaborators"
      | "projectIds"
      | "dependencies",
    from: string | readonly string[],
    to: string | readonly string[],
  ): Promise<{
    version: number;
    workItem: ProjectBoardSnapshot["workItems"][number];
  }> {
    const headers = await this.mutationHeaders();
    const url = `/api/projects/${encodeURIComponent(projectId)}/work-items/${encodeURIComponent(workItemId)}`;

    return firstValueFrom(
      this.http.patch<{
        version: number;
        workItem: ProjectBoardSnapshot["workItems"][number];
      }>(
        url,
        { boardVersion, changes: { [field]: { from, to } } },
        { headers },
      ),
    );
  }

  async loadAvailableMembers(): Promise<readonly ProjectMemberOption[]> {
    const accounts: EmployeeDirectoryResponse["accounts"] = [];
    let offset = 0;
    let hasMore = true;
    while (hasMore) {
      const response = await firstValueFrom(
        this.http.get<EmployeeDirectoryResponse>("/api/hrm/accounts", {
          params: new HttpParams().set("q", "").set("offset", offset),
        }),
      );
      accounts.push(...response.accounts);
      hasMore = response.hasMore;
      offset += response.pageSize;
    }
    return accounts.map((employee) => ({
      value: employee.employeeNumber,
      label: employee.displayName,
      description: employee.jobTitle ?? "",
    }));
  }

  private async mutationHeaders(): Promise<HttpHeaders> {
    if (!this.csrfToken) {
      const session = await firstValueFrom(
        this.http.get<AppsSessionResponse>("/api/apps/session"),
      );
      this.csrfToken = session.csrfToken;
    }
    return new HttpHeaders({ "X-CSRF-TOKEN": this.csrfToken });
  }
}
