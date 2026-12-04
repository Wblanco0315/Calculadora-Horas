import { Component, inject, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonDirective } from 'primeng/button';
import { Checkbox } from 'primeng/checkbox';
import { OverlayBadge } from 'primeng/overlaybadge';
import { Popover } from 'primeng/popover';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerFilter, tablerSettings, tablerTag } from '@ng-icons/tabler-icons';
import { WorkNodeState } from '../../services/work-node.state';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { workNodeColor } from '../../utils/work-node-style.util';

/**
 * Tag filter of the package sidebar: a button (with the number of applied tags as a badge) that
 * opens a popover with every category and its values. Same category = OR, different = AND.
 */
@Component({
  selector: 'app-work-tag-filter',
  standalone: true,
  imports: [FormsModule, ButtonDirective, Checkbox, OverlayBadge, Popover, NgIcon, TranslatePipe],
  viewProviders: [provideIcons({ tablerFilter, tablerSettings, tablerTag })],
  host: { class: 'flex shrink-0' },
  templateUrl: './work-tag-filter.component.html',
})
export class WorkTagFilterComponent {
  protected readonly state = inject(WorkNodeState);

  /** Asks the page to open the tag manager. */
  readonly manageTags = output<void>();

  protected readonly colorOf = workNodeColor;

  protected openManager(popover: Popover): void {
    popover.hide();
    this.manageTags.emit();
  }
}
