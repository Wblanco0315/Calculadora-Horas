import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { ButtonDirective } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { ColorPicker } from 'primeng/colorpicker';
import { Chip } from 'primeng/chip';
import { ConfirmationService } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerPlus, tablerTrash, tablerCheck, tablerX } from '@ng-icons/tabler-icons';
import { Tag, TagCategory } from '../../interfaces/work-node.interface';
import { WorkNodeState } from '../../services/work-node.state';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { LanguageService } from '../../../../core/services/language.service';
import { normalizeHexColor, workNodeColor } from '../../utils/work-node-style.util';

interface CategoryFormModel {
  name: string;
  color: string;
}

/** One tag category: rename, recolor, delete, and add / rename / remove its values. */
@Component({
  selector: 'app-tag-category-editor',
  standalone: true,
  imports: [FormField, ButtonDirective, InputText, ColorPicker, Chip, NgIcon, TranslatePipe],
  viewProviders: [provideIcons({ tablerPlus, tablerTrash, tablerCheck, tablerX })],
  templateUrl: './tag-category-editor.component.html',
})
export class TagCategoryEditorComponent {
  private readonly state = inject(WorkNodeState);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);

  readonly category = input.required<TagCategory>();

  /** Value being renamed; `null` while adding new values. */
  protected readonly editingTag = signal<Tag | null>(null);

  /** Name and color follow the stored category (it only changes after a save). */
  protected readonly model = linkedSignal<CategoryFormModel>(() => ({
    name: this.category().name,
    color: this.category().color ?? workNodeColor(null),
  }));
  protected readonly categoryForm = form(this.model);

  /** New value, or the rename of `editingTag`; independent of the category so saves don't reset it. */
  protected readonly valueModel = signal({ value: '' });
  protected readonly valueForm = form(this.valueModel);

  protected readonly color = computed(() => workNodeColor(this.category().color));

  protected saveCategory(): void {
    const category = this.category();
    const name = this.model().name.trim();
    const color = normalizeHexColor(this.model().color);
    if (!name) {
      this.restoreCategory();
      return;
    }
    if (name === category.name && color === normalizeHexColor(category.color)) return;
    void this.state.saveCategory({ id: category.id, name, color }).then((ok) => {
      if (!ok) this.restoreCategory();
    });
  }

  private restoreCategory(): void {
    const category = this.category();
    this.model.set({ name: category.name, color: category.color ?? workNodeColor(null) });
  }

  protected async saveValue(): Promise<void> {
    const value = this.valueModel().value.trim();
    if (!value) return;
    const editing = this.editingTag();
    // Clear right away so fast typing goes into a fresh value; restore the text if the save fails.
    this.resetValue();
    const ok = await this.state.saveTag({
      id: editing?.id ?? crypto.randomUUID(),
      categoryId: this.category().id,
      value,
    });
    if (!ok && !this.valueModel().value) {
      this.editingTag.set(editing);
      this.valueModel.set({ value });
    }
  }

  protected startRename(tag: Tag): void {
    this.editingTag.set(tag);
    this.valueModel.set({ value: tag.value });
  }

  protected resetValue(): void {
    this.editingTag.set(null);
    this.valueModel.set({ value: '' });
  }

  protected confirmDeleteTag(tag: Tag): void {
    this.confirmation.confirm({
      header: this.languageService.t('work.tagManager.deleteValue'),
      message: this.languageService.t('work.confirm.deleteTag', { name: tag.value }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => {
        if (this.editingTag()?.id === tag.id) this.resetValue();
        void this.state.deleteTag(tag.id);
      },
    });
  }

  protected confirmDeleteCategory(): void {
    const category = this.category();
    this.confirmation.confirm({
      header: this.languageService.t('work.tagManager.deleteCategory'),
      message: this.languageService.t('work.confirm.deleteCategory', { name: category.name }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.state.deleteCategory(category.id),
    });
  }
}
