import { Injectable, computed, inject, signal } from '@angular/core';
import { CodeLinkType, CodeLinkTypeInput } from '../interfaces/code-link.interface';
import { CodeLinkApiService } from './code-link-api.service';

/** User-defined link types, shared by the link form, the link lists and the repositories overview. */
@Injectable({ providedIn: 'root' })
export class CodeLinkTypeState {
  private readonly api = inject(CodeLinkApiService);

  readonly types = signal<CodeLinkType[]>([]);
  readonly isLoaded = signal(false);
  readonly byId = computed(() => new Map(this.types().map((type) => [type.id, type])));

  /** Loads the types once (later calls reuse them). */
  async ensureLoaded(): Promise<void> {
    if (this.isLoaded() || !this.api.isAvailable) return;
    try {
      this.types.set(await this.api.getTypes());
      this.isLoaded.set(true);
    } catch (error) {
      this.api.notifyError('types', error);
    }
  }

  save(input: CodeLinkTypeInput): Promise<boolean> {
    return this.run(this.api.saveType(input));
  }

  remove(id: string): Promise<boolean> {
    return this.run(this.api.deleteType(id));
  }

  private async run(request: Promise<CodeLinkType[]>): Promise<boolean> {
    try {
      this.types.set(await request);
      this.isLoaded.set(true);
      return true;
    } catch (error) {
      this.api.notifyError('types', error);
      return false;
    }
  }
}
