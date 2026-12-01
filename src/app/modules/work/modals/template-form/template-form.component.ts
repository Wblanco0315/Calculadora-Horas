import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { Dialog } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerDeviceFloppy, tablerTemplate } from '@ng-icons/tabler-icons';
import { WorkNode } from '../../interfaces/work-node.interface';
import { WorkSection } from '../../interfaces/work-section.interface';
import { WorkSectionApiService } from '../../services/work-section-api.service';
import { WorkTemplateState } from '../../services/work-template.state';
import { SECTION_ICON_SET, sectionKindMeta, sectionsToSpecs } from '../../utils/work-section.util';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';

/** Saves a package's tabs (with its kanban columns, without content) as a template. */
export interface TemplateFormRequest {
  node: WorkNode;
  sections: WorkSection[];
}

@Component({
  selector: 'app-template-form',
  standalone: true,
  imports: [Dialog, ButtonDirective, InputText, NgIcon, TranslatePipe],
  viewProviders: [provideIcons({ ...SECTION_ICON_SET, tablerDeviceFloppy, tablerTemplate })],
  templateUrl: './template-form.component.html',
})
export class TemplateFormComponent {
  private readonly api = inject(WorkSectionApiService);
  private readonly templateState = inject(WorkTemplateState);

  readonly request = input<TemplateFormRequest | null>(null);
  readonly closed = output<void>();

  protected readonly name = linkedSignal(() => this.request()?.node.name ?? '');
  protected readonly isSaving = signal(false);
  protected readonly tabs = computed(() =>
    (this.request()?.sections ?? []).map((section) => ({ id: section.id, meta: sectionKindMeta(section.kind), title: section.title }))
  );

  protected close(): void {
    this.closed.emit();
  }

  protected async save(): Promise<void> {
    const request = this.request();
    const name = this.name().trim();
    if (!request || !name || this.isSaving()) return;
    this.isSaving.set(true);
    try {
      // Kanban sections keep their column names (not their cards).
      const columns = new Map<string, string[]>();
      for (const section of request.sections.filter((s) => s.kind === 'kanban')) {
        const data = await this.api.getSectionData(section.id);
        columns.set(
          section.id,
          data.columns.map((column) => column.title)
        );
      }
      const saved = await this.templateState.save({
        id: crypto.randomUUID(),
        name,
        icon: request.node.icon,
        color: request.node.color,
        sections: sectionsToSpecs(request.sections, columns),
      });
      if (saved) this.closed.emit();
    } catch (error) {
      this.api.notifyError(error);
    } finally {
      this.isSaving.set(false);
    }
  }
}
