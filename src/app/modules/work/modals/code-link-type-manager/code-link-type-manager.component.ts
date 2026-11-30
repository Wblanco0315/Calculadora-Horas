import { Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Dialog } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { ColorPicker } from 'primeng/colorpicker';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerPlus, tablerTag, tablerTrash } from '@ng-icons/tabler-icons';
import { CodeLinkType } from '../../interfaces/code-link.interface';
import { CodeLinkTypeState } from '../../services/code-link-type.state';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { WORK_NODE_COLORS, normalizeHexColor, workNodeColor } from '../../utils/work-node-style.util';

/**
 * Catalog of user-defined link types (e.g. "Hotfix", "QA"): add, rename (on blur or Enter),
 * recolor and delete. Deleting a type leaves its links without type.
 */
@Component({
  selector: 'app-code-link-type-manager',
  standalone: true,
  imports: [FormsModule, Dialog, ButtonDirective, InputText, ColorPicker, ConfirmDialog, NgIcon, TranslatePipe],
  providers: [ConfirmationService],
  viewProviders: [provideIcons({ tablerPlus, tablerTag, tablerTrash })],
  templateUrl: './code-link-type-manager.component.html',
})
export class CodeLinkTypeManagerComponent {
  protected readonly state = inject(CodeLinkTypeState);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);

  readonly visible = input(false);
  readonly closed = output<void>();

  protected readonly newName = signal('');
  protected readonly colorOf = workNodeColor;

  protected async add(): Promise<void> {
    const name = this.newName().trim();
    if (!name) return;
    const color = WORK_NODE_COLORS[this.state.types().length % WORK_NODE_COLORS.length];
    if (await this.state.save({ id: crypto.randomUUID(), name, color })) this.newName.set('');
  }

  protected rename(type: CodeLinkType, value: string): void {
    const name = value.trim();
    if (!name || name === type.name) return;
    void this.state.save({ id: type.id, name, color: type.color });
  }

  protected recolor(type: CodeLinkType, value: string | null): void {
    const color = normalizeHexColor(value);
    if (!color || color === type.color) return;
    void this.state.save({ id: type.id, name: type.name, color });
  }

  protected confirmDelete(type: CodeLinkType): void {
    this.confirmation.confirm({
      header: this.languageService.t('work.linkType.deleteTitle'),
      message: this.languageService.t('work.linkType.deleteConfirm', { name: type.name }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.state.remove(type.id),
    });
  }
}
