import { Injectable, inject } from '@angular/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { ErrorReportService } from '../../../core/services/error-report.service';
import {
  KanbanColumnInput,
  SectionData,
  WorkEventInput,
  WorkItemInput,
  WorkSection,
  WorkSectionInput,
  WorkTemplate,
} from '../interfaces/work-section.interface';
import { DESKTOP_ONLY_ERROR } from './work-node-api.service';

/** Backend error codes with a translation (`work.error.<code>`). */
const KNOWN_ERRORS = [
  'not_found',
  'name_required',
  'duplicate_name',
  'invalid_section',
  'section_required',
  'title_required',
  'invalid_date',
  DESKTOP_ONLY_ERROR,
];

/**
 * Tauri commands for package sections (tabs, page, kanban, to-do, calendar) and user templates
 * (local SQLite). Section mutations return the node's sections; content mutations return the
 * section's whole `SectionData`.
 */
@Injectable({ providedIn: 'root' })
export class WorkSectionApiService {
  private readonly errorReport = inject(ErrorReportService);
  readonly isAvailable = isTauri();

  getSections(nodeId: string): Promise<WorkSection[]> {
    return this.call('get_work_sections', { nodeId });
  }

  saveSection(section: WorkSectionInput): Promise<WorkSection[]> {
    return this.call('save_work_section', { section: { columns: [], ...section } });
  }

  saveSectionContent(id: string, content: string): Promise<void> {
    return this.call('save_work_section_content', { id, content });
  }

  reorderSections(nodeId: string, ids: string[]): Promise<WorkSection[]> {
    return this.call('reorder_work_sections', { nodeId, ids });
  }

  deleteSection(id: string): Promise<WorkSection[]> {
    return this.call('delete_work_section', { id });
  }

  getSectionData(sectionId: string): Promise<SectionData> {
    return this.call('get_work_section_data', { sectionId });
  }

  saveColumn(column: KanbanColumnInput): Promise<SectionData> {
    return this.call('save_kanban_column', { column });
  }

  reorderColumns(sectionId: string, ids: string[]): Promise<SectionData> {
    return this.call('reorder_kanban_columns', { sectionId, ids });
  }

  deleteColumn(id: string): Promise<SectionData> {
    return this.call('delete_kanban_column', { id });
  }

  saveItem(item: WorkItemInput): Promise<SectionData> {
    return this.call('save_work_item', { item });
  }

  /** Moves an item to `columnId` (kanban; null for to-do) with the new order of that list. */
  moveItem(id: string, columnId: string | null, ids: string[]): Promise<SectionData> {
    return this.call('move_work_item', { id, columnId, ids });
  }

  deleteItem(id: string): Promise<SectionData> {
    return this.call('delete_work_item', { id });
  }

  saveEvent(event: WorkEventInput): Promise<SectionData> {
    return this.call('save_work_event', { event });
  }

  deleteEvent(id: string): Promise<SectionData> {
    return this.call('delete_work_event', { id });
  }

  getTemplates(): Promise<WorkTemplate[]> {
    return this.call('get_work_templates');
  }

  saveTemplate(template: WorkTemplate): Promise<WorkTemplate[]> {
    const { builtIn: _builtIn, descriptionKey: _key, ...stored } = template;
    return this.call('save_work_template', { template: stored });
  }

  deleteTemplate(id: string): Promise<WorkTemplate[]> {
    return this.call('delete_work_template', { id });
  }

  /** Shows a translated toast for a failed section request. */
  notifyError(error: unknown): void {
    this.errorReport.report('work-section', error, { knownCodes: KNOWN_ERRORS });
  }

  private call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    if (!this.isAvailable) return Promise.reject(DESKTOP_ONLY_ERROR);
    return invoke<T>(command, args);
  }
}
