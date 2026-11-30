/** `p-tag` severity for a Bitbucket pull request state. */
export function prStateSeverity(state: string): 'success' | 'info' | 'danger' | 'secondary' {
  switch (state) {
    case 'OPEN':
      return 'info';
    case 'MERGED':
      return 'success';
    case 'DECLINED':
      return 'danger';
    default:
      return 'secondary';
  }
}

/** Translation key of a pull request state (`work.prState.open`, ...). */
export function prStateKey(state: string): string {
  return `work.prState.${state.toLowerCase()}`;
}
