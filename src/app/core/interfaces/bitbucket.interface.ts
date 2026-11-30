/**
 * Bitbucket Cloud credentials: Atlassian account email + API token. They are account-wide; each
 * feature picks one of the workspaces the account can access.
 */
export interface BitbucketConfig {
  email: string;
  token: string;
}

export interface BitbucketConnectionTest {
  displayName: string;
  workspaceCount: number;
}

export interface BitbucketWorkspace {
  slug: string;
  name: string;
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
  'bitbucket_token_without_scopes',
  'bitbucket_forbidden',
  'bitbucket_not_found',
  'bitbucket_rate_limited',
  'bitbucket_network',
] as const;
