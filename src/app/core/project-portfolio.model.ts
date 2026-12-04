export type ProjectPortfolioStatus = 'ACTIVE' | 'ARCHIVED';
export type ProjectMembershipStatus = 'ACTIVE' | 'LEFT';
export type ProjectListFilter = 'ACTIVE' | 'ARCHIVED' | 'ALL';
export type ProjectListSort = 'PINNED' | 'UPDATED' | 'DURATION' | 'TASKS';
export type ProjectListView = 'GRID' | 'TABLE';

export interface ProjectPortfolioSummary {
  activeCount: number;
  archivedCount: number;
  myTotalPendingTasks: number;
  longestProject: {
    id: string;
    name: string;
    durationDays: number;
  } | null;
}

export interface ProjectTaskStats {
  total: number;
  completed: number;
  completionRate: number;
  myPending: number;
}

export interface ProjectPortfolioMember {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface ProjectPortfolioItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: ProjectPortfolioStatus;
  membershipStatus: ProjectMembershipStatus;
  isPinned: boolean;
  myRole: string;
  joinedAt: string;
  leftAt: string | null;
  durationDays: number;
  taskStats: ProjectTaskStats;
  members: ProjectPortfolioMember[];
  memberCount: number;
  updatedAt: string;
}

export interface ProjectPortfolioResponse {
  summary: ProjectPortfolioSummary;
  items: ProjectPortfolioItem[];
}

export interface CreatedProject {
  id: string;
  slug: string;
  name: string;
}
