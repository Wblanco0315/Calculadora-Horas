import { Component, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { ConfirmationService } from 'primeng/api';
import { FormField, form, maxLength, required, submit } from '@angular/forms/signals';
import { Dialog } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { Select } from 'primeng/select';
import { MultiSelect } from 'primeng/multiselect';
import { ColorPicker } from 'primeng/colorpicker';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerCheck, tablerDeviceFloppy, tablerFolderPlus, tablerPencil, tablerSettings, tablerTrash } from '@ng-icons/tabler-icons';
import { WorkNodeFormRequest } from '../../interfaces/work-node.interface';
import { WorkNodeState } from '../../services/work-node.state';
import { WorkTemplateState } from '../../services/work-template.state';
import { WorkTemplate } from '../../interfaces/work-section.interface';
import { LanguageService } from '../../../../core/services/language.service';
import { SECTION_ICON_SET, sectionKindMeta } from '../../utils/work-section.util';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { TagChipComponent } from '../../components/tag-chip/tag-chip.component';
import {
  DEFAULT_WORK_NODE_COLOR,
  DEFAULT_WORK_NODE_ICON,
  WORK_NODE_COLORS,
  WORK_NODE_ICONS,
  WORK_NODE_ICON_SET,
  normalizeHexColor,
} from '../../utils/work-node-style.util';

interface WorkNodeFormModel {
  name: string;
  icon: string;
  color: string;
  tagIds: string[];
}

const NAME_MAX_LENGTH = 120;

/** Create or edit a work package: name, icon, color and own tags (the description is edited in the package detail). */
@Component({
  selector: 'app-work-node-form',
  standalone: true,
  imports: [
    FormField,
    Dialog,
    ButtonDirective,
    InputText,
    Select,
    MultiSelect,
    ColorPicker,
    NgIcon,
    TagChipComponent,
    TranslatePipe,
  ],
  viewProviders: [
    provideIcons({ ...WORK_NODE_ICON_SET, ...SECTION_ICON_SET, tablerCheck, tablerDeviceFloppy, tablerFolderPlus, tablerPencil, tablerSettings, tablerTrash }),
  ],
  templateUrl: './work-node-form.component.html',
})
export class WorkNodeFormComponent {
  protected readonly state = inject(WorkNodeState);
  protected readonly templateState = inject(WorkTemplateState);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);

  /** Open request; the dialog is visible while it is set. */
  readonly request = input<WorkNodeFormRequest | null>(null);
  readonly closed = output<void>();
  readonly manageTags = output<void>();

  protected readonly icons = WORK_NODE_ICONS;
  protected readonly colors = WORK_NODE_COLORS;
  protected readonly isSaving = signal(false);
  protected readonly isEdit = computed(() => !!this.request()?.node);

  private readonly parent = computed(() => {
    const parentId = this.request()?.node?.parentId ?? this.request()?.parentId;
    return parentId ? this.state.nodeById().get(parentId) ?? null : null;
  });

  protected readonly parentName = computed(() => this.parent()?.name ?? null);

  /** Tags the package receives from its parent chain, shown read-only (dashed) under the selector. */
  protected readonly inheritedTags = computed(() => {
    const parent = this.parent();
    return parent ? this.state.resolveTags(parent).map((tag) => ({ ...tag, inherited: true })) : [];
  });

  /** Resets every time a new request arrives. */
  protected readonly model = linkedSignal<WorkNodeFormModel>(() => {
    const node = this.request()?.node;
    return {
      name: node?.name ?? '',
      icon: node?.icon ?? DEFAULT_WORK_NODE_ICON,
      color: node?.color ?? DEFAULT_WORK_NODE_COLOR,
      tagIds: node ? [...node.tagIds] : [],
    };
  });

  /**
   * Validation starts on the first save attempt: PrimeNG paints a field red as soon as it is invalid,
   * so an empty name would look like an error the moment the dialog opens.
   */
  private readonly submitted = linkedSignal(() => {
    this.request();
    return false;
  });

  protected readonly nodeForm = form(this.model, (path) => {
    required(path.name, { when: () => this.submitted() });
    maxLength(path.name, NAME_MAX_LENGTH);
  });

  protected readonly selectedColor = computed(() => normalizeHexColor(this.model().color));

  /** Template of a new package (its tabs); the blank one by default. */
  protected readonly templateId = linkedSignal(() => {
    this.request();
    return 'builtin:blank';
  });
  protected readonly template = computed(
    () => this.templateState.templates().find((template) => template.id === this.templateId()) ?? this.templateState.builtIn()[0]
  );
  protected readonly sectionMeta = sectionKindMeta;

  constructor() {
    effect(() => {
      if (this.request() && !this.request()?.node) void this.templateState.ensureLoaded();
    });
  }

  /** Picks a template and takes its icon and color. */
  protected pickTemplate(template: WorkTemplate): void {
    this.templateId.set(template.id);
    this.model.update((value) => ({
      ...value,
      icon: template.icon ?? value.icon,
      color: template.color ?? value.color,
    }));
  }

  protected confirmDeleteTemplate(template: WorkTemplate, event: Event): void {
    event.stopPropagation();
    this.confirmation.confirm({
      header: this.languageService.t('work.templates.deleteTitle'),
      message: this.languageService.t('work.templates.deleteConfirm', { name: template.name }),
      acceptLabel: this.languageService.t('work.delete'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => {
        void this.templateState.remove(template.id);
        if (this.templateId() === template.id) this.templateId.set('builtin:blank');
      },
    });
  }

  protected pickColor(color: string): void {
    this.model.update((value) => ({ ...value, color }));
  }

  protected close(): void {
    this.closed.emit();
  }

  protected save(): void {
    const request = this.request();
    if (!request) return;
    this.submitted.set(true);

    void submit(this.nodeForm, async () => {
      const value = this.model();
      this.isSaving.set(true);
      try {
        const saved = await this.state.saveNode(
          {
            id: request.node?.id ?? crypto.randomUUID(),
            parentId: request.node ? request.node.parentId : request.parentId,
            name: value.name.trim(),
            description: request.node?.description ?? null,
            icon: value.icon || null,
            color: normalizeHexColor(value.color),
            tagIds: value.tagIds,
            sections: request.node ? undefined : this.template().sections,
          },
          !request.node
        );
        if (saved) this.closed.emit();
      } finally {
        this.isSaving.set(false);
      }
    });
  }
}
