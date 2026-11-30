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
  /** User-defined link type (`CodeLinkType.id`). */
  linkTypeId: string | null;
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
  linkTypeId: string | null;
}

/** Editable part of an existing link: its type and its package. */
export interface CodeLinkUpdate {
  id: number;
  linkTypeId: string | null;
  workNodeId: string | null;
}

/**
 * What the link form starts with: a fixed ticket (ticket detail) or a fixed package (package
 * detail). With `link` the form edits that link (type and package) instead of creating one.
 */
export interface CodeLinkFormRequest {
  ticketId: number | null;
  ticketSubject: string | null;
  ticketProject?: string | null;
  workNodeId: string | null;
  link?: CodeLink;
}

/** User-defined kind of relation between a ticket and its code (e.g. "Hotfix", "QA"). */
export interface CodeLinkType {
  id: string;
  name: string;
  color: string | null;
  sortOrder: number;
}

export interface CodeLinkTypeInput {
  id: string;
  name: string;
  color: string | null;
}
