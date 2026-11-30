/** Bitbucket Cloud credentials: Atlassian account email + API token, and the workspace slug. */
export interface BitbucketConfig {
  email: string;
  token: string;
  workspace: string;
}

export interface BitbucketConnectionTest {
  displayName: string;
  workspaceName: string;
}

export interface BitbucketRepository {
  slug: string;
  name: string;
  fullName: string;
}

/** Pull request state as reported by Bitbucket. */
export type PullRequestState = 'OPEN' | 'MERGED' | 'DECLINED' | 'SUPERSEDED';

export interface PullRequest {
  id: number;
  repoSlug: string;
  title: string;
  state: PullRequestState | string;
  author: string;
  sourceBranch: string;
  destinationBranch: string;
  url: string;
  updatedAt: string;
}

/** Stable error codes returned by the Bitbucket commands (translated as `work.error.<code>`). */
export const BITBUCKET_ERRORS = [
  'bitbucket_not_configured',
  'bitbucket_unauthorized',
  'bitbucket_not_found',
  'bitbucket_rate_limited',
  'bitbucket_network',
] as const;
