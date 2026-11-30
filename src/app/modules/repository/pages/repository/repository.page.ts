import { Component, computed, effect, inject, resource, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ButtonDirective } from 'primeng/button';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { InputText } from 'primeng/inputtext';
import { SelectButton } from 'primeng/selectbutton';
import { Skeleton } from 'primeng/skeleton';
import { Tag } from 'primeng/tag';
import { TreeTableModule } from 'primeng/treetable';
import { TreeNode } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerBrandBitbucket,
  tablerDeviceDesktop,
  tablerExternalLink,
  tablerFolder,
  tablerGitBranch,
  tablerGitCommit,
  tablerGitPullRequest,
  tablerRefresh,
  tablerSearch,
  tablerTicket,
} from '@ng-icons/tabler-icons';
import { CodeRefKind } from '../../../../core/interfaces/bitbucket.interface';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { CodeLink } from '../../../work/interfaces/code-link.interface';
import { CODE_LINK_STALE_MS, CodeLinkApiService } from '../../../work/services/code-link-api.service';
import { CodeLinkTypeState } from '../../../work/services/code-link-type.state';
import { CodeLinkTypeChipComponent } from '../../../work/components/code-link-type-chip/code-link-type-chip.component';
import { WorkPackageApiService } from '../../../../core/services/openproject/work-package-api.service';
import { CODE_REF_KINDS, codeRefIcon, codeStateKey, codeStateSeverity, shortRef } from '../../../work/utils/code-ref.util';

/** A linked reference (PR, branch or commit) with the tickets linked to it. */
interface ReferenceRow {
  type: 'reference';
  link: CodeLink;
  ticketCount: number;
}

/** One ticket linked to the reference above it. */
interface TicketRow {
  type: 'ticket';
  link: CodeLink;
}

type Row = ReferenceRow | TicketRow;

/**
 * Overview of everything linked in Bitbucket: one row per pull request, branch or commit (reference,
 * name, branch, repository, state, tickets, date) and its linked tickets below it (ticket,
 * OpenProject project, link type) in a tree table. A click on a reference shows or hides its
 * tickets; a click on a ticket opens it.
 */
@Component({
  selector: 'app-repository-page',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    ButtonDirective,
    IconField,
    InputIcon,
    InputText,
    SelectButton,
    Skeleton,
    Tag,
    TreeTableModule,
    NgIcon,
    TranslatePipe,
    CodeLinkTypeChipComponent,
  ],
  viewProviders: [
    provideIcons({
      tablerBrandBitbucket,
      tablerDeviceDesktop,
      tablerExternalLink,
      tablerFolder,
      tablerGitBranch,
      tablerGitCommit,
      tablerGitPullRequest,
      tablerRefresh,
      tablerSearch,
      tablerTicket,
    }),
  ],
  host: { class: 'flex flex-1 min-h-0 w-full' },
  templateUrl: './repository.page.html',
})
export class RepositoryPage {
  private readonly api = inject(CodeLinkApiService);
  private readonly router = inject(Router);
  private readonly languageService = inject(LanguageService);
  private readonly workPackageApi = inject(WorkPackageApiService);
  protected readonly typeState = inject(CodeLinkTypeState);

  protected readonly isAvailable = this.api.isAvailable;
  protected readonly kind = signal<CodeRefKind>('pr');
  protected readonly query = signal('');
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly isRefreshing = signal(false);

  /** Kinds with their label and how many references of each are linked. */
  protected readonly kindOptions = computed(() => {
    this.languageService.currentLang();
    const totals = this.totals();
    return CODE_REF_KINDS.map((item) => ({
      ...item,
      text: this.languageService.t(`repository.kind.${item.kind}`),
      count: totals[item.kind],
    }));
  });

  protected readonly links = resource({
    params: () => (this.isAvailable ? true : undefined),
    loader: () => this.api.getAllLinks(),
  });

  /** References of the chosen kind matching the search, each with its tickets as children. */
  protected readonly nodes = computed<TreeNode<Row>[]>(() => {
    const links = this.links.hasValue() ? this.links.value() : [];
    const needle = this.query().trim().toLowerCase().replace(/^#/, '');
    const expanded = this.expanded();

    const groups = new Map<string, CodeLink[]>();
    for (const link of links) {
      if (link.kind !== this.kind()) continue;
      const key = referenceKey(link);
      groups.set(key, [...(groups.get(key) ?? []), link]);
    }

    const result: TreeNode<Row>[] = [];
    for (const [key, group] of groups) {
      const first = group[0];
      const referenceMatches = !needle || referenceText(first).includes(needle);
      const tickets = referenceMatches ? group : group.filter((link) => ticketText(link).includes(needle));
      if (tickets.length === 0) continue;
      result.push({
        key,
        data: { type: 'reference', link: first, ticketCount: group.length },
        // A search that matches one of its tickets opens the reference to show it.
        expanded: expanded.has(key) || (!!needle && group.some((link) => ticketText(link).includes(needle))),
        leaf: false,
        children: tickets.map((link) => ({ key: `${key}#${link.ticketId}`, data: { type: 'ticket', link }, leaf: true })),
      });
    }
    return result;
  });

  private readonly totals = computed<Record<CodeRefKind, number>>(() => {
    const links = this.links.hasValue() ? this.links.value() : [];
    const count = (kind: CodeRefKind) => new Set(links.filter((l) => l.kind === kind).map(referenceKey)).size;
    return { pr: count('pr'), branch: count('branch'), commit: count('commit') };
  });

  protected readonly canRefresh = computed(() =>
    (this.links.hasValue() ? this.links.value() : []).some((link) => link.kind !== 'commit')
  );

  protected readonly iconOf = codeRefIcon;
  protected readonly shortRef = shortRef;
  protected readonly stateSeverity = codeStateSeverity;
  protected readonly stateKey = codeStateKey;

  private refreshedOnce = false;
  private projectsFilled = false;

  constructor() {
    if (this.isAvailable) void this.typeState.ensureLoaded();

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

  protected typeOf(link: CodeLink) {
    return link.linkTypeId ? this.typeState.byId().get(link.linkTypeId) ?? null : null;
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

  protected onKindChange(kind: CodeRefKind | null): void {
    if (kind) this.kind.set(kind);
  }

  protected toggle(key: string): void {
    this.expanded.update((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  protected onRowClick(node: TreeNode<Row>): void {
    const row = node.data;
    if (!row) return;
    if (row.type === 'reference') {
      if (node.key) this.toggle(node.key);
    } else {
      void this.router.navigate(['/dashboard/tickets', row.link.ticketId]);
    }
  }

  protected async open(link: CodeLink, event: Event): Promise<void> {
    event.stopPropagation();
    if (!link.url) return;
    try {
      await openUrl(link.url);
    } catch {
      window.open(link.url, '_blank', 'noopener');
    }
  }

  /** Re-reads pull requests and branches from Bitbucket (all of them by default). */
  protected async refresh(ids?: number[], notify = true): Promise<void> {
    const links = this.links.hasValue() ? this.links.value() : [];
    const targets = ids ?? links.filter((link) => link.kind !== 'commit').map((link) => link.id);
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
}

function referenceKey(link: CodeLink): string {
  return `${link.workspace}/${link.repoSlug}/${link.kind}/${link.refId}`;
}

function referenceText(link: CodeLink): string {
  return [link.refId, link.title, link.workspace, link.repoSlug, link.sourceBranch, link.author].join(' ').toLowerCase();
}

function ticketText(link: CodeLink): string {
  return `${link.ticketId} ${link.ticketSubject ?? ''}`.toLowerCase();
}
