import { SectionSpec } from './work-section.interface';

/** Custom work package (a node of the user's work tree). Mirrors `model::work_node` in Rust. */
export interface WorkNode {
  id: string;
  parentId: string | null;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  sortOrder: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  /** Tags assigned to this node. */
  tagIds: string[];
  /** Tags inherited from its ancestors (never repeats an own tag). */
  inheritedTagIds: string[];
}

export interface WorkNodeInput {
  id: string;
  parentId: string | null;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  tagIds: string[];
  /** Tabs of a new package (from a template); ignored on update. */
  sections?: SectionSpec[];
}

export interface Tag {
  id: string;
  categoryId: string;
  value: string;
}

export interface TagCategory {
  id: string;
  name: string;
  color: string | null;
  sortOrder: number;
  tags: Tag[];
}

export interface TagCategoryInput {
  id: string;
  name: string;
  color: string | null;
}

export interface TagInput {
  id: string;
  categoryId: string;
  value: string;
}

/** Full work tree as returned by every work/tag command. */
export interface WorkTree {
  nodes: WorkNode[];
  tagCategories: TagCategory[];
}

/** A tag resolved with its category, ready to display as `Category: value`. */
export interface ResolvedTag {
  id: string;
  value: string;
  categoryId: string;
  categoryName: string;
  color: string | null;
  inherited: boolean;
}

/** Create/edit request for the work node form modal. */
export interface WorkNodeFormRequest {
  /** Node being edited; absent when creating. */
  node?: WorkNode;
  /** Parent for a new node (`null` for a root package). */
  parentId: string | null;
}
