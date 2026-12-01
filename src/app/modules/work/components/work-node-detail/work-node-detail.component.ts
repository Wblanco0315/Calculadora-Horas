import { Component, computed, effect, inject, input, linkedSignal, output, resource, signal, viewChild } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { Menu } from 'primeng/menu';
import { ButtonDirective } from 'primeng/button';
import { TreeTableModule } from 'primeng/treetable';
import { Tab, TabList, TabPanel, TabPanels, Tabs } from 'primeng/tabs';
import { ConfirmationService, MenuItem, TreeNode } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerArchive,
  tablerArchiveOff,
  tablerArrowLeft,
  tablerArrowRight,
  tablerDotsVertical,
  tablerTemplate,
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
import { WorkSection } from '../../interfaces/work-section.interface';
import { WorkSectionApiService } from '../../services/work-section-api.service';
import { WorkTemplateState } from '../../services/work-template.state';
import { SECTION_ICON_SET, sectionKindMeta } from '../../utils/work-section.util';
import { SectionPageComponent } from '../section-page/section-page.component';
import { SectionKanbanComponent } from '../section-kanban/section-kanban.component';
import { SectionTodoComponent } from '../section-todo/section-todo.component';
import { SectionCalendarComponent } from '../section-calendar/section-calendar.component';
import { SectionFormComponent, SectionFormRequest } from '../../modals/section-form/section-form.component';
import { TemplateFormComponent, TemplateFormRequest } from '../../modals/template-form/template-form.component';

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
  imports: [
    ButtonDirective,
    TreeTableModule,
    Tabs,
    TabList,
    Tab,
    TabPanels,
    TabPanel,
    Menu,
    CdkDropList,
    CdkDrag,
    NgIcon,
    TranslatePipe,
    TagChipComponent,
    CodeLinkSectionComponent,
    MarkdownViewComponent,
    RichTextEditorComponent,
    SectionPageComponent,
    SectionKanbanComponent,
    SectionTodoComponent,
    SectionCalendarComponent,
    SectionFormComponent,
    TemplateFormComponent,
  ],
  viewProviders: [
    provideIcons({
      ...WORK_NODE_ICON_SET,
      ...SECTION_ICON_SET,
      tablerArchive,
      tablerArchiveOff,
      tablerArrowLeft,
      tablerArrowRight,
      tablerDotsVertical,
      tablerTemplate,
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

  private readonly sectionApi = inject(WorkSectionApiService);
  private readonly templateState = inject(WorkTemplateState);
  private readonly tabMenu = viewChild<Menu>('tabMenu');

  protected readonly tags = computed(() => this.state.resolveTags(this.node()));

  /** The package tabs (built-in and custom sections), in their order. */
  private readonly sectionsResource = resource({
    params: () => (this.sectionApi.isAvailable ? this.node().id : undefined),
    loader: ({ params }) => this.sectionApi.getSections(params),
  });
  protected readonly sections = computed(() => (this.sectionsResource.hasValue() ? this.sectionsResource.value() : []));

  /**
   * Selected tab: kept while it exists; otherwise a tab of the kind last chosen in any package
   * (`state.detailTab`), or the first one.
   */
  protected readonly activeId = linkedSignal<WorkSection[], string | null>({
    source: this.sections,
    computation: (sections, previous) => {
      if (previous?.value && sections.some((section) => section.id === previous.value)) return previous.value;
      const kind = this.state.detailTab();
      return (sections.find((section) => section.kind === kind) ?? sections[0])?.id ?? null;
    },
  });

  protected readonly sectionForm = signal<SectionFormRequest | null>(null);
  protected readonly templateForm = signal<TemplateFormRequest | null>(null);
  private readonly menuSection = signal<WorkSection | null>(null);

  /** Options of the tab whose menu is open: rename (custom), move, remove (not Información). */
  protected readonly tabMenuItems = computed<MenuItem[]>(() => {
    this.languageService.currentLang();
    const section = this.menuSection();
    if (!section) return [];
    const sections = this.sections();
    const index = sections.findIndex((item) => item.id === section.id);
    const t = (key: string) => this.languageService.t(key);
    const items: MenuItem[] = [];
    if (!sectionKindMeta(section.kind).builtIn) {
      items.push({ label: t('work.sections.rename'), command: () => this.openSectionForm(section) });
    }
    items.push(
      { label: t('work.sections.moveLeft'), disabled: index <= 0, command: () => this.move(section, -1) },
      { label: t('work.sections.moveRight'), disabled: index >= sections.length - 1, command: () => this.move(section, 1) }
    );
    if (section.kind !== 'info') {
      items.push({ separator: true }, { label: t('work.sections.remove'), command: () => this.confirmRemove(section) });
    }
    return items;
  });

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

  protected readonly metaOf = (section: WorkSection) => sectionKindMeta(section.kind);

  protected labelOf(section: WorkSection): string {
    return section.title || this.languageService.t(sectionKindMeta(section.kind).labelKey);
  }

  protected readonly iconOf = workNodeIcon;
  protected readonly colorOf = workNodeColor;

  constructor() {
    effect(() => {
      const error = this.sectionsResource.error();
      if (error) this.sectionApi.notifyError(error);
    });
  }

  protected selectTab(id: string | number | undefined): void {
    const section = this.sections().find((item) => item.id === id);
    if (!section) return;
    this.activeId.set(section.id);
    this.state.detailTab.set(section.kind);
  }

  protected openTabMenu(event: Event, section: WorkSection): void {
    event.stopPropagation();
    event.preventDefault();
    this.menuSection.set(section);
    this.tabMenu()?.toggle(event);
  }

  protected openSectionForm(section?: WorkSection): void {
    this.sectionForm.set({ nodeId: this.node().id, sections: this.sections(), section });
  }

  protected openTemplateForm(): void {
    void this.templateState.ensureLoaded();
    this.templateForm.set({ node: this.node(), sections: this.sections() });
  }

  protected onSectionSaved(result: { sections: WorkSection[]; id: string }): void {
    this.sectionsResource.set(result.sections);
    this.selectTab(result.id);
  }

  protected onPageSaved(id: string, content: string): void {
    this.sectionsResource.update((sections) => sections?.map((section) => (section.id === id ? { ...section, content } : section)));
  }

  protected onTabDrop(event: CdkDragDrop<WorkSection[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    const sections = [...this.sections()];
    moveItemInArray(sections, event.previousIndex, event.currentIndex);
    void this.reorder(sections);
  }

  private move(section: WorkSection, offset: number): void {
    const sections = [...this.sections()];
    const index = sections.findIndex((item) => item.id === section.id);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= sections.length) return;
    moveItemInArray(sections, index, target);
    void this.reorder(sections);
  }

  /** Shows the new order at once, then stores it (and reloads on failure). */
  private async reorder(sections: WorkSection[]): Promise<void> {
    this.sectionsResource.set(sections);
    try {
      this.sectionsResource.set(await this.sectionApi.reorderSections(this.node().id, sections.map((section) => section.id)));
    } catch (error) {
      this.sectionApi.notifyError(error);
      this.sectionsResource.reload();
    }
  }

  private confirmRemove(section: WorkSection): void {
    const builtIn = sectionKindMeta(section.kind).builtIn;
    this.confirmation.confirm({
      header: this.languageService.t('work.sections.removeTitle'),
      message: this.languageService.t(builtIn ? 'work.sections.removeBuiltIn' : 'work.sections.removeConfirm', {
        name: this.labelOf(section),
      }),
      acceptLabel: this.languageService.t('work.sections.remove'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.remove(section),
    });
  }

  private async remove(section: WorkSection): Promise<void> {
    try {
      this.sectionsResource.set(await this.sectionApi.deleteSection(section.id));
    } catch (error) {
      this.sectionApi.notifyError(error);
    }
  }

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
