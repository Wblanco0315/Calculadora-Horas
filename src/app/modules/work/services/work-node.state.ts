import { WorkSectionKind } from '../interfaces/work-section.interface';
import { Injectable, computed, inject, signal } from '@angular/core';
import { TreeNode } from 'primeng/api';
import { NotificationService } from '../../../core/services/notification.service';
import { ErrorReportService } from '../../../core/services/error-report.service';
import {
  ResolvedTag,
  Tag,
  TagCategory,
  TagCategoryInput,
  TagInput,
  WorkNode,
  WorkNodeInput,
  WorkTree,
} from '../interfaces/work-node.interface';
import { DESKTOP_ONLY_ERROR, WorkNodeApiService } from './work-node-api.service';

/** Error codes returned by the backend that have their own translation (`work.error.<code>`). */
const KNOWN_ERRORS = ['name_required', 'not_found', 'parent_not_found', 'invalid_move', 'duplicate_name', DESKTOP_ONLY_ERROR];

/** Lower-cases and strips accents so the search ignores them. */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Views of the package detail. */
/** Kind of the tab last chosen in a package detail (kept when another package is selected). */
export type WorkNodeDetailTab = WorkSectionKind;

export interface TagFilterGroup {
  label: string;
  items: { label: string; value: string }[];
}

/** State of the work module: the work tree, the tag catalog, selection, expansion and filters. */
@Injectable({ providedIn: 'root' })
export class WorkNodeState {
  private readonly api = inject(WorkNodeApiService);
  private readonly notification = inject(NotificationService);
  private readonly errorReport = inject(ErrorReportService);

  readonly isAvailable = this.api.isAvailable;
  readonly tree = signal<WorkTree>({ nodes: [], tagCategories: [] });
  readonly isLoaded = signal(false);
  readonly selectedId = signal<string | null>(null);
  readonly expandedIds = signal<ReadonlySet<string>>(new Set());
  readonly showArchived = signal(false);
  /** Whether the package tree sidebar is expanded; kept here so it survives navigation. */
  readonly treeOpen = signal(true);
  /** Tab shown in the package detail; kept when another package is selected. */
  readonly detailTab = signal<WorkNodeDetailTab>('info');
  readonly filterTagIds = signal<string[]>([]);
  /** Text typed in the sidebar search; matches package names. */
  readonly textQuery = signal('');
  readonly textFilterActive = computed(() => this.textQuery().trim().length > 0);

  readonly categories = computed<TagCategory[]>(() => this.tree().tagCategories);

  readonly nodeById = computed(() => new Map(this.tree().nodes.map((node) => [node.id, node])));

  /** Children per parent id (`null` = roots), ordered by `sortOrder`. */
  readonly childrenByParent = computed(() => {
    const map = new Map<string | null, WorkNode[]>();
    for (const node of this.tree().nodes) {
      const siblings = map.get(node.parentId) ?? [];
      siblings.push(node);
      map.set(node.parentId, siblings);
    }
    for (const siblings of map.values()) {
      siblings.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    }
    return map;
  });

  readonly tagById = computed(() => {
    const map = new Map<string, { tag: Tag; category: TagCategory }>();
    for (const category of this.categories()) {
      for (const tag of category.tags) {
        map.set(tag.id, { tag, category });
      }
    }
    return map;
  });

  readonly tagFilterGroups = computed<TagFilterGroup[]>(() =>
    this.categories()
      .filter((category) => category.tags.length > 0)
      .map((category) => ({
        label: category.name,
        items: category.tags.map((tag) => ({ label: tag.value, value: tag.id })),
      }))
  );

  readonly tagFilterActive = computed(() => this.filterTagIds().length > 0);
  readonly filterTagSet = computed<ReadonlySet<string>>(() => new Set(this.filterTagIds()));
  readonly canDrag = computed(() => !this.textFilterActive() && !this.tagFilterActive());

  /**
   * Nodes that match the active filters (`null` when there are none): the name contains the search
   * text and the own or inherited tags satisfy the tag filter.
   */
  readonly matchingIds = computed<ReadonlySet<string> | null>(() => {
    const selected = this.filterTagIds();
    const query = normalize(this.textQuery().trim());
    if (selected.length === 0 && !query) return null;

    // Same category: any value matches (OR). Different categories: all must match (AND).
    const required = new Map<string, Set<string>>();
    for (const tagId of selected) {
      const entry = this.tagById().get(tagId);
      if (!entry) continue;
      const values = required.get(entry.category.id) ?? new Set<string>();
      values.add(tagId);
      required.set(entry.category.id, values);
    }

    const matches = new Set<string>();
    for (const node of this.tree().nodes) {
      if (query && !normalize(node.name).includes(query)) continue;
      const effective = new Set([...node.tagIds, ...node.inheritedTagIds]);
      const ok = [...required.values()].every((values) => [...values].some((tagId) => effective.has(tagId)));
      if (ok) matches.add(node.id);
    }
    return matches;
  });

  /** PrimeNG tree value: archived subtrees hidden unless requested; tag filter keeps matches and their ancestors. */
  readonly treeNodes = computed<TreeNode<WorkNode>[]>(() => {
    const children = this.childrenByParent();
    const showArchived = this.showArchived();
    const matches = this.matchingIds();
    const expanded = this.expandedIds();

    const build = (parentId: string | null): TreeNode<WorkNode>[] => {
      const result: TreeNode<WorkNode>[] = [];
      for (const node of children.get(parentId) ?? []) {
        if (node.archived && !showArchived) continue;
        const childNodes = build(node.id);
        const isMatch = !matches || matches.has(node.id);
        if (!isMatch && childNodes.length === 0) continue;
        result.push({
          key: node.id,
          label: node.name,
          data: node,
          children: childNodes,
          leaf: childNodes.length === 0,
          expanded: expanded.has(node.id) || (!!matches && childNodes.length > 0),
        });
      }
      return result;
    };

    return build(null);
  });

  readonly selectedNode = computed<WorkNode | null>(() => {
    const id = this.selectedId();
    return id ? this.nodeById().get(id) ?? null : null;
  });

  /** Ancestors of the node, root first (the node itself excluded). */
  ancestorsOf(node: WorkNode): WorkNode[] {
    const path: WorkNode[] = [];
    const seen = new Set<string>([node.id]);
    let parentId = node.parentId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = this.nodeById().get(parentId);
      if (!parent) break;
      path.unshift(parent);
      parentId = parent.parentId;
    }
    return path;
  }

  childrenOf(nodeId: string): WorkNode[] {
    const list = this.childrenByParent().get(nodeId) ?? [];
    return this.showArchived() ? list : list.filter((node) => !node.archived);
  }

  /** Own tags first, then inherited ones, each resolved with its category. */
  resolveTags(node: WorkNode): ResolvedTag[] {
    const resolve = (tagId: string, inherited: boolean): ResolvedTag | null => {
      const entry = this.tagById().get(tagId);
      if (!entry) return null;
      return {
        id: tagId,
        value: entry.tag.value,
        categoryId: entry.category.id,
        categoryName: entry.category.name,
        color: entry.category.color,
        inherited,
      };
    };
    return [
      ...node.tagIds.map((id) => resolve(id, false)),
      ...node.inheritedTagIds.map((id) => resolve(id, true)),
    ].filter((tag): tag is ResolvedTag => tag !== null);
  }

  /** Number of nodes below `nodeId` (all levels, archived included). */
  descendantCount(nodeId: string): number {
    const children = this.childrenByParent().get(nodeId) ?? [];
    return children.reduce((total, child) => total + 1 + this.descendantCount(child.id), 0);
  }

  async load(): Promise<void> {
    if (!this.isAvailable) {
      this.isLoaded.set(true);
      return;
    }
    await this.run(this.api.getWorkTree());
    this.isLoaded.set(true);
  }

  select(id: string | null): void {
    this.selectedId.set(id);
    if (!id) return;
    const node = this.nodeById().get(id);
    if (node) this.expand(this.ancestorsOf(node).map((ancestor) => ancestor.id));
  }

  toggleFilterTag(tagId: string): void {
    this.filterTagIds.update((ids) => (ids.includes(tagId) ? ids.filter((id) => id !== tagId) : [...ids, tagId]));
  }

  /** True when `nodeId` is `ancestorId` itself or lies anywhere below it. */
  isWithin(nodeId: string, ancestorId: string): boolean {
    let current: WorkNode | undefined = this.nodeById().get(nodeId);
    while (current) {
      if (current.id === ancestorId) return true;
      current = current.parentId ? this.nodeById().get(current.parentId) : undefined;
    }
    return false;
  }

  setExpanded(id: string, expanded: boolean): void {
    this.expandedIds.update((current) => {
      const next = new Set(current);
      if (expanded) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  private expand(ids: string[]): void {
    if (ids.length === 0) return;
    this.expandedIds.update((current) => new Set([...current, ...ids]));
  }

  async saveNode(input: WorkNodeInput, isNew: boolean): Promise<boolean> {
    const ok = await this.run(this.api.saveWorkNode(input), isNew ? 'work.toast.created' : 'work.toast.updated');
    if (ok && isNew) {
      if (input.parentId) this.expand([input.parentId]);
      this.select(input.id);
    }
    return ok;
  }

  /**
   * Moves a node next to `previousSiblingId` under `parentId` (first child when absent).
   * The position is translated to the full sibling list, which may include hidden archived nodes.
   */
  async moveNode(id: string, parentId: string | null, previousSiblingId: string | null): Promise<void> {
    const siblings = (this.childrenByParent().get(parentId) ?? []).filter((node) => node.id !== id);
    const index = previousSiblingId ? siblings.findIndex((node) => node.id === previousSiblingId) + 1 : 0;
    const ok = await this.run(this.api.moveWorkNode(id, parentId, Math.max(index, 0)));
    if (ok && parentId) this.expand([parentId]);
    if (!ok) {
      // Rebuild the tree from the last known state to undo the optimistic drop.
      this.tree.update((tree) => ({ ...tree }));
    }
  }

  setArchived(node: WorkNode, archived: boolean): Promise<boolean> {
    return this.run(
      this.api.setWorkNodeArchived(node.id, archived),
      archived ? 'work.toast.archived' : 'work.toast.restored'
    );
  }

  async deleteNode(node: WorkNode): Promise<boolean> {
    const ok = await this.run(this.api.deleteWorkNode(node.id), 'work.toast.deleted');
    if (ok && !this.nodeById().has(this.selectedId() ?? '')) {
      this.selectedId.set(node.parentId);
    }
    return ok;
  }

  saveCategory(input: TagCategoryInput): Promise<boolean> {
    return this.run(this.api.saveTagCategory(input));
  }

  async deleteCategory(id: string): Promise<boolean> {
    const ok = await this.run(this.api.deleteTagCategory(id));
    if (ok) this.dropMissingFilterTags();
    return ok;
  }

  saveTag(input: TagInput): Promise<boolean> {
    return this.run(this.api.saveTag(input));
  }

  async deleteTag(id: string): Promise<boolean> {
    const ok = await this.run(this.api.deleteTag(id));
    if (ok) this.dropMissingFilterTags();
    return ok;
  }

  private dropMissingFilterTags(): void {
    const known = this.tagById();
    this.filterTagIds.update((ids) => ids.filter((id) => known.has(id)));
  }

  /** Applies the returned tree; on failure shows a translated error toast. */
  private async run(request: Promise<WorkTree>, successKey?: string): Promise<boolean> {
    try {
      this.tree.set(await request);
      if (successKey) this.notification.success(successKey);
      return true;
    } catch (error) {
      this.errorReport.report('work-node', error, { knownCodes: KNOWN_ERRORS });
      return false;
    }
  }
}
