import {
  tablerBinaryTree2,
  tablerBrandGit,
  tablerCalendar,
  tablerChecklist,
  tablerFileText,
  tablerInfoCircle,
  tablerLayoutKanban,
} from '@ng-icons/tabler-icons';
import { SectionSpec, WorkSection, WorkSectionKind, WorkTemplate } from '../interfaces/work-section.interface';

/** What each section kind looks like and whether it is one of the built-in tabs. */
export interface SectionKindMeta {
  kind: WorkSectionKind;
  icon: string;
  /** Translation key of the kind name (also the label of built-in tabs). */
  labelKey: string;
  /** Translation key of a one-line description, shown when adding a section. */
  descriptionKey: string;
  builtIn: boolean;
}

export const SECTION_KINDS: readonly SectionKindMeta[] = [
  { kind: 'info', icon: 'tablerInfoCircle', labelKey: 'work.info', descriptionKey: 'work.sections.kind.infoHint', builtIn: true },
  { kind: 'subpackages', icon: 'tablerBinaryTree2', labelKey: 'work.subpackages', descriptionKey: 'work.sections.kind.subpackagesHint', builtIn: true },
  { kind: 'repositories', icon: 'tablerBrandGit', labelKey: 'work.code.title', descriptionKey: 'work.sections.kind.repositoriesHint', builtIn: true },
  { kind: 'page', icon: 'tablerFileText', labelKey: 'work.sections.kind.page', descriptionKey: 'work.sections.kind.pageHint', builtIn: false },
  { kind: 'kanban', icon: 'tablerLayoutKanban', labelKey: 'work.sections.kind.kanban', descriptionKey: 'work.sections.kind.kanbanHint', builtIn: false },
  { kind: 'todo', icon: 'tablerChecklist', labelKey: 'work.sections.kind.todo', descriptionKey: 'work.sections.kind.todoHint', builtIn: false },
  { kind: 'calendar', icon: 'tablerCalendar', labelKey: 'work.sections.kind.calendar', descriptionKey: 'work.sections.kind.calendarHint', builtIn: false },
];

/** Icons of the section kinds; register with `provideIcons(SECTION_ICON_SET)`. */
export const SECTION_ICON_SET = {
  tablerInfoCircle,
  tablerBinaryTree2,
  tablerBrandGit,
  tablerFileText,
  tablerLayoutKanban,
  tablerChecklist,
  tablerCalendar,
};

export function sectionKindMeta(kind: WorkSectionKind): SectionKindMeta {
  return SECTION_KINDS.find((meta) => meta.kind === kind) ?? SECTION_KINDS[0];
}

/** Translator used to build the predefined templates in the current language. */
type Translate = (key: string) => string;

/** Default kanban columns (translated). */
export function defaultKanbanColumns(t: Translate): string[] {
  return [t('work.sections.kanban.defaultTodo'), t('work.sections.kanban.defaultDoing'), t('work.sections.kanban.defaultDone')];
}

const builtIn = (kind: WorkSectionKind): SectionSpec => ({ kind, title: '', columns: [] });

/** Templates that come with the app, in the current language. */
export function builtInTemplates(t: Translate): WorkTemplate[] {
  const custom = (kind: WorkSectionKind, titleKey: string, columns: string[] = []): SectionSpec => ({
    kind,
    title: t(titleKey),
    columns,
  });
  return [
    {
      id: 'builtin:blank',
      name: t('work.templates.blank'),
      descriptionKey: 'work.templates.blankHint',
      icon: 'tablerFolder',
      color: null,
      builtIn: true,
      sections: [builtIn('info'), builtIn('subpackages'), builtIn('repositories')],
    },
    {
      id: 'builtin:project',
      name: t('work.templates.project'),
      descriptionKey: 'work.templates.projectHint',
      icon: 'tablerLayoutKanban',
      color: '#2563EB',
      builtIn: true,
      sections: [
        builtIn('info'),
        custom('kanban', 'work.sections.kind.kanban', defaultKanbanColumns(t)),
        custom('todo', 'work.sections.kind.todo'),
        builtIn('subpackages'),
        builtIn('repositories'),
      ],
    },
    {
      id: 'builtin:agenda',
      name: t('work.templates.agenda'),
      descriptionKey: 'work.templates.agendaHint',
      icon: 'tablerCalendar',
      color: '#059669',
      builtIn: true,
      sections: [builtIn('info'), custom('calendar', 'work.sections.kind.calendar'), custom('todo', 'work.templates.pending')],
    },
    {
      id: 'builtin:notes',
      name: t('work.templates.notes'),
      descriptionKey: 'work.templates.notesHint',
      icon: 'tablerNotes',
      color: '#D97706',
      builtIn: true,
      sections: [builtIn('info'), custom('page', 'work.templates.notesPage'), builtIn('subpackages')],
    },
  ];
}

/** Specs of a package's current tabs (to save them as a template). */
export function sectionsToSpecs(sections: WorkSection[], kanbanColumns: Map<string, string[]>): SectionSpec[] {
  return sections.map((section) => ({
    kind: section.kind,
    title: section.title,
    columns: section.kind === 'kanban' ? kanbanColumns.get(section.id) ?? [] : [],
  }));
}
