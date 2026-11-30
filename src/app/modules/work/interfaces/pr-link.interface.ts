/** A ticket ↔ pull request link with the PR data cached at the last sync. */
export interface PrLink {
  id: number;
  ticketId: number;
  ticketSubject: string | null;
  workspace: string;
  repoSlug: string;
  prId: number;
  workNodeId: string | null;
  title: string;
  state: string;
  author: string;
  sourceBranch: string;
  destinationBranch: string;
  url: string;
  prUpdatedAt: string;
  /** Unix milliseconds of the last read from Bitbucket. */
  syncedAt: number;
  createdAt: string;
}

export interface PrLinkInput {
  ticketId: number;
  ticketSubject: string | null;
  workspace: string;
  repoSlug: string;
  prId: number;
  workNodeId: string | null;
}

/** What the link form starts with: a fixed ticket (ticket detail) or a fixed package (package detail). */
export interface PrLinkFormRequest {
  ticketId: number | null;
  ticketSubject: string | null;
  workNodeId: string | null;
}
