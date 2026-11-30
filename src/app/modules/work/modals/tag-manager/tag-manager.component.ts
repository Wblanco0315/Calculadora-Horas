import { Component, inject, input, output, signal } from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { Dialog } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerPlus, tablerTags } from '@ng-icons/tabler-icons';
import { WorkNodeState } from '../../services/work-node.state';
import { TagCategoryEditorComponent } from '../../components/tag-category-editor/tag-category-editor.component';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { WORK_NODE_COLORS } from '../../utils/work-node-style.util';

/** Tag catalog: categories (Client, Type, Country...) and their values. */
@Component({
  selector: 'app-tag-manager',
  standalone: true,
  imports: [FormField, Dialog, ButtonDirective, InputText, NgIcon, TranslatePipe, TagCategoryEditorComponent],
  viewProviders: [provideIcons({ tablerPlus, tablerTags })],
  templateUrl: './tag-manager.component.html',
})
export class TagManagerComponent {
  protected readonly state = inject(WorkNodeState);

  readonly visible = input(false);
  readonly closed = output<void>();

  protected readonly model = signal({ name: '' });
  protected readonly categoryForm = form(this.model);

  protected async addCategory(): Promise<void> {
    const name = this.model().name.trim();
    if (!name) return;
    const index = this.state.categories().length % WORK_NODE_COLORS.length;
    const ok = await this.state.saveCategory({ id: crypto.randomUUID(), name, color: WORK_NODE_COLORS[index] });
    if (ok) this.model.set({ name: '' });
  }
}
