/** Built-in tabs of every package. */
export type BuiltInSectionKind = 'info' | 'subpackages' | 'repositories';
/** Sections the user adds to a package. */
export type CustomSectionKind = 'page' | 'kanban' | 'todo' | 'calendar';
export type WorkSectionKind = BuiltInSectionKind | CustomSectionKind;

/** One tab of a package. Mirrors `model::work_section::WorkSection` in Rust. */
export interface WorkSection {
  id: string;
  nodeId: string;
  kind: WorkSectionKind;
  /** Empty for built-in tabs (their label is translated). */
  title: string;
  /** Page sections: Markdown body. */
  content: string;
  sortOrder: number;
}

export interface WorkSectionInput {
  id: string;
  nodeId: string;
  kind: WorkSectionKind;
  title: string;
  /** Initial kanban columns. */
  columns?: string[];
}

/** Section shape stored in templates and sent when a package is created. */
export interface SectionSpec {
  kind: WorkSectionKind;
  title: string;
  columns: string[];
}

export interface KanbanColumn {
  id: string;
  sectionId: string;
  title: string;
  color: string | null;
  sortOrder: number;
}

export interface KanbanColumnInput {
  id: string;
  sectionId: string;
  title: string;
  color: string | null;
}

/** A kanban card (`columnId` set) or a to-do task (`columnId` null). */
export interface WorkItem {
  id: string;
  sectionId: string;
  columnId: string | null;
  title: string;
  notes: string;
  done: boolean;
  /** `YYYY-MM-DD`. */
  dueDate: string | null;
  /** Optional OpenProject ticket. */
  ticketId: number | null;
  sortOrder: number;
}

export interface WorkItemInput {
  id: string;
  sectionId: string;
  columnId: string | null;
  title: string;
  notes: string;
  done: boolean;
  dueDate: string | null;
  ticketId: number | null;
}

/**
 * Calendar event. Dates are local ISO strings: `YYYY-MM-DD` when `allDay`, otherwise
 * `YYYY-MM-DDTHH:mm`.
 */
export interface WorkEvent {
  id: string;
  sectionId: string;
  title: string;
  notes: string;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  color: string | null;
  ticketId: number | null;
}

export type WorkEventInput = WorkEvent;

/** Everything stored in one section. */
export interface SectionData {
  columns: KanbanColumn[];
  items: WorkItem[];
  events: WorkEvent[];
}

/** Template: the predefined ones live in the app (`builtIn`), the user's in SQLite. */
export interface WorkTemplate {
  id: string;
  name: string;
  icon: string | null;
  color: string | null;
  sections: SectionSpec[];
  builtIn?: boolean;
  /** Translation key of a predefined template's description. */
  descriptionKey?: string;
}
