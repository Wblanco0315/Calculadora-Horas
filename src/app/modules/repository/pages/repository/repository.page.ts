import { Component, computed, effect, inject, resource, signal, untracked } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { ConfirmationService } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerDeviceDesktop, tablerRefresh } from '@ng-icons/tabler-icons';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { LanguageService } from '../../../../core/services/language.service';
import { CodeLink, CodeLinkFormRequest } from '../../../work/interfaces/code-link.interface';
import { CODE_LINK_STALE_MS, CodeLinkApiService } from '../../../work/services/code-link-api.service';
import { CodeLinkFormComponent } from '../../../work/modals/code-link-form/code-link-form.component';
import { CodeReferenceTableComponent } from '../../../work/components/code-reference-table/code-reference-table.component';
import { shortRef } from '../../../work/utils/code-ref.util';
import { WorkPackageApiService } from '../../../../core/services/openproject/work-package-api.service';

/**
 * Overview of everything linked in Bitbucket, listed with the shared code reference table. Loads
 * every link, fills the OpenProject project of older links and refreshes stale pull requests and
 * branches once in the background.
 */
@Component({
  selector: 'app-repository-page',
  standalone: true,
  imports: [ButtonDirective, ConfirmDialog, NgIcon, TranslatePipe, CodeLinkFormComponent, CodeReferenceTableComponent],
  providers: [ConfirmationService],
  viewProviders: [provideIcons({ tablerDeviceDesktop, tablerRefresh })],
  host: { class: 'flex flex-1 min-h-0 w-full' },
  templateUrl: './repository.page.html',
})
export class RepositoryPage {
  private readonly api = inject(CodeLinkApiService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly languageService = inject(LanguageService);
  private readonly workPackageApi = inject(WorkPackageApiService);

  protected readonly isAvailable = this.api.isAvailable;
  protected readonly isRefreshing = signal(false);
  protected readonly formRequest = signal<CodeLinkFormRequest | null>(null);

  protected readonly links = resource({
    params: () => (this.isAvailable ? true : undefined),
    loader: () => this.api.getAllLinks(),
  });

  protected readonly rows = computed(() => (this.links.hasValue() ? this.links.value() : []));
  protected readonly canRefresh = computed(() => this.rows().some((link) => link.kind !== 'commit'));

  private refreshedOnce = false;
  private projectsFilled = false;

  constructor() {
    // Links created before the project was cached get it from OpenProject once.
    effect(() => {
      if (!this.links.hasValue() || this.projectsFilled) return;
      this.projectsFilled = true;
      const missing = [...new Set(this.links.value().filter((link) => !link.ticketProject).map((link) => link.ticketId))];
      if (missing.length > 0) untracked(() => void this.fillProjects(missing));
    });

    // Stale pull requests and branches are refreshed once in the background.
    effect(() => {
      if (!this.links.hasValue() || this.refreshedOnce) return;
      const stale = this.links
        .value()
        .filter((link) => link.kind !== 'commit' && Date.now() - link.syncedAt > CODE_LINK_STALE_MS)
        .map((link) => link.id);
      this.refreshedOnce = true;
      if (stale.length > 0) untracked(() => void this.refresh(stale, false));
    });
    effect(() => {
      const error = this.links.error();
      if (error) this.api.notifyError('overview', error);
    });
  }

  /** Reads the subject and project of each ticket from OpenProject and stores them on its links. */
  private async fillProjects(ticketIds: number[]): Promise<void> {
    for (const ticketId of ticketIds) {
      try {
        const info = await this.workPackageApi.getTicketInfo(String(ticketId));
        if (!info.success || !info.project_name) continue;
        const subject = info.subject ?? null;
        const project = info.project_name;
        await this.api.setTicketInfo(ticketId, subject, project);
        this.links.update((rows) =>
          rows?.map((link) =>
            link.ticketId === ticketId ? { ...link, ticketProject: project, ticketSubject: subject ?? link.ticketSubject } : link
          )
        );
      } catch (error) {
        this.api.logError('ticket-info', error);
      }
    }
  }

  /** Re-reads pull requests and branches from Bitbucket (all of them by default). */
  protected async refresh(ids?: number[], notify = true): Promise<void> {
    const targets = ids ?? this.rows().filter((link) => link.kind !== 'commit').map((link) => link.id);
    if (targets.length === 0 || this.isRefreshing()) return;
    this.isRefreshing.set(true);
    try {
      const updated = new Map((await this.api.refresh(targets)).map((link) => [link.id, link]));
      this.links.update((rows) => rows?.map((link) => updated.get(link.id) ?? link));
    } catch (error) {
      if (notify) this.api.notifyError('refresh', error);
      else this.api.logError('refresh', error);
    } finally {
      this.isRefreshing.set(false);
    }
  }

  protected editLink(link: CodeLink): void {
    this.formRequest.set({
      ticketId: null,
      ticketSubject: link.ticketSubject,
      ticketProject: link.ticketProject,
      workNodeId: null,
      link,
    });
  }

  protected onLinked(): void {
    this.links.reload();
  }

  protected confirmUnlink(link: CodeLink): void {
    this.confirmation.confirm({
      header: this.languageService.t('work.code.unlinkTitle'),
      message: this.languageService.t('work.code.unlinkConfirm', {
        ref: shortRef(link.kind, link.refId),
        ticket: link.ticketId,
      }),
      acceptLabel: this.languageService.t('work.code.unlink'),
      rejectLabel: this.languageService.t('common.cancel'),
      acceptButtonProps: { severity: 'danger', size: 'small' },
      rejectButtonProps: { severity: 'secondary', variant: 'outlined', size: 'small' },
      accept: () => void this.unlink(link),
    });
  }

  private async unlink(link: CodeLink): Promise<void> {
    try {
      await this.api.unlink(link.id);
      this.links.update((rows) => rows?.filter((row) => row.id !== link.id));
    } catch (error) {
      this.api.notifyError('unlink', error);
    }
  }
}
