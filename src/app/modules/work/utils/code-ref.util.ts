import { CodeRefKind } from '../../../core/interfaces/bitbucket.interface';

/** Kinds in display order, with their icon and translation key. */
export const CODE_REF_KINDS: readonly { kind: CodeRefKind; icon: string; label: string }[] = [
  { kind: 'pr', icon: 'tablerGitPullRequest', label: 'work.code.kind.pr' },
  { kind: 'branch', icon: 'tablerGitBranch', label: 'work.code.kind.branch' },
  { kind: 'commit', icon: 'tablerGitCommit', label: 'work.code.kind.commit' },
];

export function codeRefIcon(kind: string): string {
  return CODE_REF_KINDS.find((item) => item.kind === kind)?.icon ?? 'tablerGitCommit';
}

/** Short reference: `#42` for a PR, the name for a branch, the first 7 characters of a commit hash. */
export function shortRef(kind: string, refId: string): string {
  if (kind === 'pr') return `#${refId}`;
  if (kind === 'commit') return refId.slice(0, 7);
  return refId;
}

/** `p-tag` severity for a state (PR states and `DELETED` for branches). */
export function codeStateSeverity(state: string): 'success' | 'info' | 'danger' | 'secondary' {
  switch (state) {
    case 'OPEN':
      return 'info';
    case 'MERGED':
      return 'success';
    case 'DECLINED':
    case 'DELETED':
      return 'danger';
    default:
      return 'secondary';
  }
}

/** Translation key of a state (`work.codeState.open`, ...). */
export function codeStateKey(state: string): string {
  return `work.codeState.${state.toLowerCase()}`;
}
