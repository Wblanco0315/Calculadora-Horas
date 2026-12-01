import { Injectable, computed, inject, signal } from '@angular/core';
import { LanguageService } from '../../../core/services/language.service';
import { NotificationService } from '../../../core/services/notification.service';
import { WorkTemplate } from '../interfaces/work-section.interface';
import { builtInTemplates } from '../utils/work-section.util';
import { WorkSectionApiService } from './work-section-api.service';

/** Package templates: the predefined ones (translated) followed by the user's, loaded once. */
@Injectable({ providedIn: 'root' })
export class WorkTemplateState {
  private readonly api = inject(WorkSectionApiService);
  private readonly languageService = inject(LanguageService);
  private readonly notification = inject(NotificationService);

  private readonly userTemplates = signal<WorkTemplate[]>([]);
  private loaded = false;

  readonly builtIn = computed(() => {
    this.languageService.currentLang();
    return builtInTemplates((key) => this.languageService.t(key));
  });
  readonly templates = computed(() => [...this.builtIn(), ...this.userTemplates()]);

  async ensureLoaded(): Promise<void> {
    if (this.loaded || !this.api.isAvailable) return;
    try {
      this.userTemplates.set(await this.api.getTemplates());
      this.loaded = true;
    } catch (error) {
      this.api.notifyError(error);
    }
  }

  async save(template: WorkTemplate): Promise<boolean> {
    try {
      this.userTemplates.set(await this.api.saveTemplate(template));
      this.loaded = true;
      this.notification.success('work.templates.saved');
      return true;
    } catch (error) {
      this.api.notifyError(error);
      return false;
    }
  }

  async remove(id: string): Promise<boolean> {
    try {
      this.userTemplates.set(await this.api.deleteTemplate(id));
      return true;
    } catch (error) {
      this.api.notifyError(error);
      return false;
    }
  }
}
