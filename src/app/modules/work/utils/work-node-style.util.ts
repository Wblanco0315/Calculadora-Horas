import {
  tablerBriefcase,
  tablerBug,
  tablerBuildingBank,
  tablerCalendar,
  tablerChecklist,
  tablerCode,
  tablerCube,
  tablerDeviceDesktop,
  tablerFlag,
  tablerFolder,
  tablerLayoutKanban,
  tablerNotes,
  tablerPackage,
  tablerRocket,
  tablerServer,
  tablerStar,
  tablerTestPipe,
  tablerUsers,
  tablerWorld,
} from '@ng-icons/tabler-icons';

export const DEFAULT_WORK_NODE_ICON = 'tablerFolder';
export const DEFAULT_WORK_NODE_COLOR = '#6366F1';

/** Icons a work package can use; register with `provideIcons(WORK_NODE_ICON_SET)`. */
export const WORK_NODE_ICON_SET = {
  tablerFolder,
  tablerBriefcase,
  tablerBuildingBank,
  tablerCode,
  tablerBug,
  tablerTestPipe,
  tablerRocket,
  tablerServer,
  tablerDeviceDesktop,
  tablerPackage,
  tablerCube,
  tablerUsers,
  tablerWorld,
  tablerFlag,
  tablerStar,
  tablerLayoutKanban,
  tablerCalendar,
  tablerChecklist,
  tablerNotes,
};

export const WORK_NODE_ICONS = Object.keys(WORK_NODE_ICON_SET);

export const WORK_NODE_COLORS = [
  '#6366F1',
  '#2563EB',
  '#0891B2',
  '#059669',
  '#65A30D',
  '#D97706',
  '#E11D48',
  '#7C3AED',
  '#64748B',
];

/** Normalizes a color to `#RRGGBB` (PrimeNG's ColorPicker returns it without `#`). */
export function normalizeHexColor(value: string | null | undefined): string | null {
  const hex = (value ?? '').trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex.toUpperCase()}` : null;
}

export function workNodeIcon(icon: string | null | undefined): string {
  return icon && icon in WORK_NODE_ICON_SET ? icon : DEFAULT_WORK_NODE_ICON;
}

export function workNodeColor(color: string | null | undefined): string {
  return normalizeHexColor(color) ?? DEFAULT_WORK_NODE_COLOR;
}
