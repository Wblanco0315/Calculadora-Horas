import { StatusOption } from '../interfaces/openproject.interface';

/** Selectable statuses plus the current one, which must always be present to be shown. */
export function withCurrentStatus(
  allowed: readonly StatusOption[] | null | undefined,
  current: { id?: string | null; name?: string | null; color?: string | null } | null | undefined
): StatusOption[] {
  const options = [...(allowed ?? [])];
  if (current?.id && current.name && !options.some((item) => item.id === current.id)) {
    options.unshift({ id: current.id, name: current.name, color: current.color ?? undefined });
  }
  return options;
}
