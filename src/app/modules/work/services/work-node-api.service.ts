import { Injectable } from '@angular/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  TagCategoryInput,
  TagInput,
  WorkNodeInput,
  WorkTree,
} from '../interfaces/work-node.interface';

/** Error code used when the work tree is requested outside the desktop app (no local SQLite). */
export const DESKTOP_ONLY_ERROR = 'desktop_only';

/**
 * Tauri commands for custom work packages and the tag catalog (local SQLite).
 * Every mutation returns the full `WorkTree`.
 */
@Injectable({ providedIn: 'root' })
export class WorkNodeApiService {
  readonly isAvailable = isTauri();

  getWorkTree(): Promise<WorkTree> {
    return this.call('get_work_tree');
  }

  saveWorkNode(node: WorkNodeInput): Promise<WorkTree> {
    return this.call('save_work_node', { node });
  }

  moveWorkNode(id: string, parentId: string | null, index: number): Promise<WorkTree> {
    return this.call('move_work_node', { id, parentId, index });
  }

  setWorkNodeArchived(id: string, archived: boolean): Promise<WorkTree> {
    return this.call('set_work_node_archived', { id, archived });
  }

  deleteWorkNode(id: string): Promise<WorkTree> {
    return this.call('delete_work_node', { id });
  }

  saveTagCategory(category: TagCategoryInput): Promise<WorkTree> {
    return this.call('save_tag_category', { category });
  }

  deleteTagCategory(id: string): Promise<WorkTree> {
    return this.call('delete_tag_category', { id });
  }

  saveTag(tag: TagInput): Promise<WorkTree> {
    return this.call('save_tag', { tag });
  }

  deleteTag(id: string): Promise<WorkTree> {
    return this.call('delete_tag', { id });
  }

  private call(command: string, args?: Record<string, unknown>): Promise<WorkTree> {
    if (!this.isAvailable) {
      return Promise.reject(DESKTOP_ONLY_ERROR);
    }
    return invoke<WorkTree>(command, args);
  }
}
