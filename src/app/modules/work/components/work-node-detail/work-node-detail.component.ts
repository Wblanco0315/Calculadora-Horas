import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { TreeTableModule } from 'primeng/treetable';
import { Tab, TabList, TabPanel, TabPanels, Tabs } from 'primeng/tabs';
import { ConfirmationService, TreeNode } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerArchive,
  tablerArchiveOff,
  tablerBinaryTree2,
  tablerBrandGit,
  tablerInfoCircle,
  tablerDeviceFloppy,
  tablerPencil,
  tablerPlus,
  tablerTrash,
} from '@ng-icons/tabler-icons';
import { ResolvedTag, WorkNode } from '../../interfaces/work-node.interface';
import { WorkNodeState } from '../../services/work-node.state';
import { TagChipComponent } from '../tag-chip/tag-chip.component';
import { CodeLinkSectionComponent } from '../code-link-section/code-link-section.component';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { MarkdownViewComponent } from '../../../../shared/components/markdown-view/markdown-view.component';
import { RichTextEditorComponent } from '../../../../shared/components/rich-text-editor/rich-text-editor.component';
import { LanguageService } from '../../../../core/services/language.service';
import { WORK_NODE_ICON_SET, workNodeColor, workNodeIcon } from '../../utils/work-node-style.util';

/** Row of the sub-package tree table. */
interface SubpackageRow {
  node: WorkNode;
  tags: ResolvedTag[];
  descendants: number;
}

/** Confirmation text by number of descendants: none, one, several. */
const DELETE_MESSAGE_KEYS = ['work.confirm.delete', 'work.confirm.deleteWithChild', 'work.confirm.deleteWithChildren'];

/**
 * Detail of the selected work package as tabs: its information (description, tags, the default
 * tab), its sub-tree and the linked repositories (PRs, branches, commits), with the package actions beside
 * the tabs. The package name and icon live in the page breadcrumb.
 */
@Component({
  selector: 'app-work-node-detail',
  standalone: true,
  imports: [ButtonDirective, TreeTableModule, Tabs, TabList, Tab, TabPanels, TabPanel, NgIcon, TranslatePipe, TagChipComponent, CodeLinkSectionComponent, MarkdownViewComponent, RichTextEditorComponent],
  viewProviders: [
    provideIcons({
      ...WORK_NODE_ICON_SET,
      tablerArchive,
      tablerArchiveOff,
      tablerBinaryTree2,
      tablerBrandGit,
      tablerInfoCircle,
      tablerDeviceFloppy,
      tablerPencil,
      tablerPlus,
      tablerTrash,
    }),
  ],
  host: { class: 'flex h-full min-h-0 w-full flex-col' },
  templateUrl: './work-node-detail.component.html',
})
export class WorkNodeDetailComponent {
  protected readonly state = inject(WorkNodeState);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);

  readonly node = input.required<WorkNode>();
  readonly edit = output<WorkNode>();
  readonly addChild = output<string>();

  protected readonly tags = computed(() => this.state.resolveTags(this.node()));

  /** Description edited in place (Markdown); closes when another package is selected. */
  protected readonly isEditingDescription = linkedSignal({ source: () => this.node().id, computation: () => false });
  protected readonly descriptionDraft = signal('');
  protected readonly isSavingDescription = signal(false);

  /**
   * Every package below the selected one, as tree table rows with their own tags and descendant
   * count. Expansion is shared with the sidebar tree through `WorkNodeState.expandedIds`.
   */
  protected readonly subtree = computed<TreeNode<SubpackageRow>[]>(() => {
    const expanded = this.state.expandedIds();
    const build = (parentId: string): TreeNode<SubpackageRow>[] =>
      this.state.childrenOf(parentId).map((child) => {
        const children = build(child.id);
        return {
          key: child.id,
          data: {
            node: child,
            tags: this.state.resolveTags(child).filter((tag) => !tag.inherited),
            descendants: this.state.descendantCount(child.id),
          },
          children,
          leaf: children.length === 0,
          expanded: expanded.has(child.id),
        };
      });
    return build(this.node().id);
  });

  protected readonly iconOf = workNodeIcon;
  protected readonly colorOf = workNodeColor;

  protected startEditDescription(): void {
    this.descriptionDraft.set(this.node().description ?? '');
    this.isEditingDescription.set(true);
  }

  protected async saveDescription(): Promise<void> {
    if (this.isSavingDescription()) return;
    const node = this.node();
    this.isSavingDescription.set(true);
    try {
      const saved = await this.state.saveNode(
        {
          id: node.id,
          parentId: node.parentId,
          name: node.name,
          description: this.descriptionDraft().trim() || null,
          color: node.color,
          icon: node.icon,
          tagIds: node.tagIds,
        },
        false
      );
      if (saved) this.isEditingDescription.set(false);
    } finally {
      this.isSavingDescription.set(false);
    }
  }

  protected toggleArchived(): void {
    const node = this.node();
    void this.state.setArchived(node, !node.archived);
  }

  protected confirmDelete(): void {
    const node = this.node();
    const count = this.state.descendantCount(node.id);
    this.confirmation.confirm({
      header: this.languageService.t('work.confirm.deleteTitle'),
      message: this.languageService.t(DELETE_MESSAGE_KEYS[Math.min(count, 2)], {
        name: node.name,
        count,
      }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.state.deleteNode(node),
    });
  }
}
