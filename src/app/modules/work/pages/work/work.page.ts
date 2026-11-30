import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { Breadcrumb } from 'primeng/breadcrumb';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { InputText } from 'primeng/inputtext';
import { SidebarModule } from 'primeng/sidebar';
import { Skeleton } from 'primeng/skeleton';
import { Tag } from 'primeng/tag';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ConfirmationService, MenuItem } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerBinaryTree2,
  tablerChevronRight,
  tablerDeviceDesktop,
  tablerLayoutSidebarLeftCollapse,
  tablerLayoutSidebarLeftExpand,
  tablerPlus,
  tablerPointer,
  tablerSearch,
  tablerSquare,
  tablerSquareCheck,
} from '@ng-icons/tabler-icons';
import { WorkNode, WorkNodeFormRequest } from '../../interfaces/work-node.interface';
import { WorkNodeState } from '../../services/work-node.state';
import { WorkNodeTreeComponent } from '../../components/work-node-tree/work-node-tree.component';
import { WorkTagFilterComponent } from '../../components/work-tag-filter/work-tag-filter.component';
import { WorkNodeDetailComponent } from '../../components/work-node-detail/work-node-detail.component';
import { WorkNodeFormComponent } from '../../modals/work-node-form/work-node-form.component';
import { TagManagerComponent } from '../../modals/tag-manager/tag-manager.component';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { WORK_NODE_ICON_SET, workNodeColor, workNodeIcon } from '../../utils/work-node-style.util';

/**
 * Custom work packages. The package tree lives in a collapsible sidebar on the left and the
 * selected package fills the rest of the content area.
 */
@Component({
  selector: 'app-work-page',
  standalone: true,
  imports: [
    ButtonDirective,
    Breadcrumb,
    IconField,
    InputIcon,
    InputText,
    SidebarModule,
    Skeleton,
    Tag,
    ConfirmDialog,
    NgIcon,
    TranslatePipe,
    WorkNodeTreeComponent,
    WorkNodeDetailComponent,
    WorkTagFilterComponent,
    WorkNodeFormComponent,
    TagManagerComponent,
  ],
  providers: [ConfirmationService],
  viewProviders: [
    provideIcons({
      ...WORK_NODE_ICON_SET,
      tablerBinaryTree2,
      tablerChevronRight,
      tablerDeviceDesktop,
      tablerLayoutSidebarLeftCollapse,
      tablerLayoutSidebarLeftExpand,
      tablerPlus,
      tablerPointer,
      tablerSearch,
      tablerSquare,
      tablerSquareCheck,
    }),
  ],
  host: { class: 'flex flex-1 min-h-0 w-full' },
  templateUrl: './work.page.html',
})
export class WorkPage implements OnInit {
  protected readonly state = inject(WorkNodeState);

  protected readonly formRequest = signal<WorkNodeFormRequest | null>(null);
  protected readonly showTagManager = signal(false);

  /**
   * Path of the selected package with each package's icon and color; ancestors carry their id so
   * they can be selected, and the package itself carries its archived flag.
   */
  protected readonly pathItems = computed<MenuItem[]>(() => {
    const node = this.state.selectedNode();
    if (!node) return [];
    return [
      ...this.state.ancestorsOf(node).map((ancestor) => ({
        id: ancestor.id,
        label: ancestor.name,
        nodeIcon: workNodeIcon(ancestor.icon),
        nodeColor: workNodeColor(ancestor.color),
      })),
      { label: node.name, nodeIcon: workNodeIcon(node.icon), nodeColor: workNodeColor(node.color), archived: node.archived },
    ];
  });

  async ngOnInit(): Promise<void> {
    await this.state.load();
  }

  protected createNode(parentId: string | null): void {
    this.formRequest.set({ parentId });
  }

  protected editNode(node: WorkNode): void {
    this.formRequest.set({ node, parentId: node.parentId });
  }
}
