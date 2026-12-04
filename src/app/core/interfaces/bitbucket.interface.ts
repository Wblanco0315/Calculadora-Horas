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

/** What a link can point to. */
export type CodeRefKind = 'pr' | 'branch' | 'commit';

/**
 * A pull request, branch or commit as read from Bitbucket.
 * - `pr`: `refId` is the PR number; `state` is `OPEN`, `MERGED`, `DECLINED` or `SUPERSEDED`.
 * - `branch`: `refId` is the branch name; `detail` is the summary of its last commit.
 * - `commit`: `refId` is the full hash; `title` is the first line of the message.
 */
export interface CodeRef {
  kind: CodeRefKind;
  refId: string;
  repoSlug: string;
  title: string;
  detail: string;
  state: string;
  author: string;
  sourceBranch: string;
  destinationBranch: string;
  url: string;
  date: string;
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
