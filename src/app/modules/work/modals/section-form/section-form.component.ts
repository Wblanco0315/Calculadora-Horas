import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Dialog } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerDeviceFloppy, tablerPencil, tablerPlus } from '@ng-icons/tabler-icons';
import { WorkSection, WorkSectionKind } from '../../interfaces/work-section.interface';
import { WorkSectionApiService } from '../../services/work-section-api.service';
import { SECTION_ICON_SET, SECTION_KINDS, defaultKanbanColumns, sectionKindMeta } from '../../utils/work-section.util';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';

/** Add a section to a package (kind and title) or rename a custom one. */
export interface SectionFormRequest {
  nodeId: string;
  /** Current tabs: built-in kinds already present are not offered again. */
  sections: WorkSection[];
  /** Rename this section instead of adding one. */
  section?: WorkSection;
}

@Component({
  selector: 'app-section-form',
  standalone: true,
  imports: [FormsModule, Dialog, ButtonDirective, InputText, NgIcon, TranslatePipe],
  viewProviders: [provideIcons({ ...SECTION_ICON_SET, tablerDeviceFloppy, tablerPencil, tablerPlus })],
  templateUrl: './section-form.component.html',
})
export class SectionFormComponent {
  private readonly api = inject(WorkSectionApiService);
  private readonly languageService = inject(LanguageService);

  readonly request = input<SectionFormRequest | null>(null);
  readonly closed = output<void>();
  /** The node's sections after the change, and the id of the section added or renamed. */
  readonly saved = output<{ sections: WorkSection[]; id: string }>();

  protected readonly isRename = computed(() => !!this.request()?.section);

  /** Custom kinds always; built-in tabs only when the package does not show them. */
  protected readonly kinds = computed(() => {
    const present = new Set((this.request()?.sections ?? []).map((section) => section.kind));
    return SECTION_KINDS.filter((meta) => !meta.builtIn || !present.has(meta.kind));
  });

  protected readonly kind = linkedSignal<WorkSectionKind>(() => this.request()?.section?.kind ?? 'page');
  /** Title follows the chosen kind until the user types one. */
  private readonly titleTouched = linkedSignal(() => {
    this.request();
    return false;
  });
  protected readonly title = linkedSignal(() => {
    const request = this.request();
    return request?.section?.title ?? this.languageService.t(sectionKindMeta('page').labelKey);
  });
  protected readonly isBuiltIn = computed(() => sectionKindMeta(this.kind()).builtIn);
  protected readonly canSave = computed(() => this.isBuiltIn() || !!this.title().trim());
  protected readonly isSaving = signal(false);

  protected onTitleInput(value: string): void {
    this.titleTouched.set(true);
    this.title.set(value);
  }

  protected pickKind(kind: WorkSectionKind): void {
    const typed = this.titleTouched();
    this.kind.set(kind);
    if (!typed) this.title.set(this.languageService.t(sectionKindMeta(kind).labelKey));
  }

  protected close(): void {
    this.closed.emit();
  }

  protected async save(): Promise<void> {
    const request = this.request();
    if (!request || !this.canSave() || this.isSaving()) return;
    const id = request.section?.id ?? crypto.randomUUID();
    const kind = this.kind();
    this.isSaving.set(true);
    try {
      const sections = await this.api.saveSection({
        id,
        nodeId: request.nodeId,
        kind,
        title: this.isBuiltIn() ? '' : this.title().trim(),
        columns: kind === 'kanban' && !request.section ? defaultKanbanColumns((key) => this.languageService.t(key)) : [],
      });
      this.saved.emit({ sections, id });
      this.closed.emit();
    } catch (error) {
      this.api.notifyError(error);
    } finally {
      this.isSaving.set(false);
    }
  }
}
