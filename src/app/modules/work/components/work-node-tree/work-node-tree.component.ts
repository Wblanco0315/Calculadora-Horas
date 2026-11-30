import { Component, inject, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TreeNode } from 'primeng/api';
import { SidebarModule } from 'primeng/sidebar';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerChevronRight, tablerPlus, tablerPoint } from '@ng-icons/tabler-icons';
import { WorkNode } from '../../interfaces/work-node.interface';
import { WorkNodeState } from '../../services/work-node.state';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { WORK_NODE_ICON_SET, workNodeColor, workNodeIcon } from '../../utils/work-node-style.util';

/** Where a dragged package would land: above, below or inside a row, or at the end of the roots. */
type DropZone = 'before' | 'after' | 'inside' | 'root';

interface DropTarget {
  id: string | null;
  zone: DropZone;
}

/**
 * Package tree built only from p-sidebar parts: each package is a p-sidebar-menu-item and its
 * sub-packages a nested p-sidebar-menu-sub. Rows can be dragged to reorder or nest them.
 */
@Component({
  selector: 'app-work-node-tree',
  standalone: true,
  imports: [NgTemplateOutlet, SidebarModule, NgIcon, TranslatePipe],
  viewProviders: [provideIcons({ ...WORK_NODE_ICON_SET, tablerChevronRight, tablerPlus, tablerPoint })],
  templateUrl: './work-node-tree.component.html',
  styleUrl: './work-node-tree.component.css',
})
export class WorkNodeTreeComponent {
  protected readonly state = inject(WorkNodeState);

  /** Asks the page to open the form for a new package under the given parent (`null` = root). */
  readonly addChild = output<string | null>();

  protected readonly dropTarget = signal<DropTarget | null>(null);
  private draggedId: string | null = null;

  protected readonly iconOf = workNodeIcon;
  protected readonly colorOf = workNodeColor;

  protected isMatch(node: WorkNode): boolean {
    const matches = this.state.matchingIds();
    return !matches || matches.has(node.id);
  }

  protected toggle(event: Event, entry: TreeNode<WorkNode>): void {
    event.stopPropagation();
    if (entry.key) this.state.setExpanded(entry.key, !entry.expanded);
  }

  protected onAddChild(event: Event, node: WorkNode): void {
    event.stopPropagation();
    this.addChild.emit(node.id);
  }

  protected onDragStart(event: DragEvent, node: WorkNode): void {
    this.draggedId = node.id;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', node.id);
    }
  }

  /** Top quarter drops before the row, bottom quarter after it, the middle nests inside it. */
  protected onDragOver(event: DragEvent, node: WorkNode): void {
    if (!this.draggedId || this.state.isWithin(node.id, this.draggedId)) return;
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = (event.clientY - rect.top) / rect.height;
    const zone: DropZone = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
    const current = this.dropTarget();
    if (current?.id !== node.id || current.zone !== zone) this.dropTarget.set({ id: node.id, zone });
  }

  protected onRootDragOver(event: DragEvent): void {
    if (!this.draggedId) return;
    event.preventDefault();
    if (this.dropTarget()?.zone !== 'root') this.dropTarget.set({ id: null, zone: 'root' });
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    const id = this.draggedId;
    const target = this.dropTarget();
    this.onDragEnd();
    if (!id || !target) return;

    const location = this.resolve(id, target);
    if (location) void this.state.moveNode(id, location.parentId, location.previousId);
  }

  protected onDragEnd(): void {
    this.draggedId = null;
    this.dropTarget.set(null);
  }

  /** Translates a drop zone into the parent and the sibling right before the moved package. */
  private resolve(id: string, target: DropTarget): { parentId: string | null; previousId: string | null } | null {
    const siblingsOf = (parentId: string | null) =>
      (this.state.childrenByParent().get(parentId) ?? []).filter((node) => node.id !== id);
    const lastOf = (parentId: string | null) => siblingsOf(parentId).at(-1)?.id ?? null;

    if (target.zone === 'root') return { parentId: null, previousId: lastOf(null) };

    const node = target.id ? this.state.nodeById().get(target.id) : undefined;
    if (!node) return null;
    if (target.zone === 'inside') return { parentId: node.id, previousId: lastOf(node.id) };
    if (target.zone === 'after') return { parentId: node.parentId, previousId: node.id };

    const siblings = siblingsOf(node.parentId);
    const index = siblings.findIndex((sibling) => sibling.id === node.id);
    return { parentId: node.parentId, previousId: index > 0 ? siblings[index - 1].id : null };
  }
}
