import { CodeRefKind } from '../../../core/interfaces/bitbucket.interface';

/** A ticket ↔ code link (pull request, branch or commit) with the Bitbucket data cached at the last sync. */
export interface CodeLink {
  id: number;
  kind: CodeRefKind;
  ticketId: number;
  ticketSubject: string | null;
  /** OpenProject project of the ticket (cached; filled in later for older links). */
  ticketProject: string | null;
  workspace: string;
  repoSlug: string;
  /** PR number, branch name or commit hash. */
  refId: string;
  workNodeId: string | null;
  title: string;
  /** Branch: summary of its last commit. Commit: full message. */
  detail: string;
  /** PR state, `DELETED` for a branch that no longer exists, empty otherwise. */
  state: string;
  author: string;
  sourceBranch: string;
  destinationBranch: string;
  url: string;
  refDate: string;
  /** Unix milliseconds of the last read from Bitbucket. */
  syncedAt: number;
  createdAt: string;
}

export interface CodeLinkInput {
  kind: CodeRefKind;
  ticketId: number;
  ticketSubject: string | null;
  ticketProject: string | null;
  workspace: string;
  repoSlug: string;
  refId: string;
  workNodeId: string | null;
}

/** Editable fields of an existing link. */
export interface CodeLinkUpdate {
  id: number;
  ticketId: number;
  ticketSubject: string | null;
  ticketProject: string | null;
  workspace: string;
  repoSlug: string;
  kind: CodeRefKind;
  refId: string;
  workNodeId: string | null;
}

/**
 * What the link form starts with: a fixed ticket (ticket detail) or a fixed package (package
 * detail). With `link` the form edits that link instead of creating one.
 */
export interface CodeLinkFormRequest {
  ticketId: number | null;
  ticketSubject: string | null;
  ticketProject?: string | null;
  workNodeId: string | null;
  link?: CodeLink;
}

