import { Component, inject, input, linkedSignal, output, signal } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerDeviceFloppy, tablerPencil } from '@ng-icons/tabler-icons';
import { WorkSection } from '../../interfaces/work-section.interface';
import { WorkSectionApiService } from '../../services/work-section-api.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { MarkdownViewComponent } from '../../../../shared/components/markdown-view/markdown-view.component';
import { RichTextEditorComponent } from '../../../../shared/components/rich-text-editor/rich-text-editor.component';

/**
 * "Página" section: a Markdown document shown rendered and edited in place with the rich text
 * editor (Ctrl+Enter saves, Esc cancels). It fills its tab and scrolls on its own.
 */
@Component({
  selector: 'app-section-page',
  standalone: true,
  imports: [ButtonDirective, NgIcon, TranslatePipe, MarkdownViewComponent, RichTextEditorComponent],
  viewProviders: [provideIcons({ tablerDeviceFloppy, tablerPencil })],
  host: { class: 'flex h-full min-h-0 flex-col gap-3 px-6 py-5 lg:px-8' },
  templateUrl: './section-page.component.html',
})
export class SectionPageComponent {
  private readonly api = inject(WorkSectionApiService);

  readonly section = input.required<WorkSection>();
  /** Emitted with the new content once it is stored. */
  readonly saved = output<string>();

  /** Content shown; follows the section and keeps what was just saved. */
  protected readonly content = linkedSignal(() => this.section().content);
  protected readonly isEditing = linkedSignal({ source: () => this.section().id, computation: () => false });
  protected readonly draft = signal('');
  protected readonly isSaving = signal(false);

  protected startEdit(): void {
    this.draft.set(this.content());
    this.isEditing.set(true);
  }

  protected async save(): Promise<void> {
    if (this.isSaving()) return;
    const content = this.draft().trim();
    this.isSaving.set(true);
    try {
      await this.api.saveSectionContent(this.section().id, content);
      this.content.set(content);
      this.isEditing.set(false);
      this.saved.emit(content);
    } catch (error) {
      this.api.notifyError(error);
    } finally {
      this.isSaving.set(false);
    }
  }
}
