import { Component, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ButtonDirective } from 'primeng/button';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { InputText } from 'primeng/inputtext';
import { Paginator, PaginatorState } from 'primeng/paginator';
import { Select } from 'primeng/select';
import { SelectButton } from 'primeng/selectbutton';
import { Skeleton } from 'primeng/skeleton';
import { Tag } from 'primeng/tag';
import { TreeTableModule } from 'primeng/treetable';
import { TreeNode } from 'primeng/api';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerExternalLink,
  tablerFilterOff,
  tablerFolder,
  tablerGitBranch,
  tablerGitCommit,
  tablerGitPullRequest,
  tablerPencil,
  tablerSearch,
  tablerTicket,
  tablerUnlink,
} from '@ng-icons/tabler-icons';
import { CodeRefKind } from '../../../../core/interfaces/bitbucket.interface';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { CodeLink } from '../../interfaces/code-link.interface';
import { CODE_REF_KINDS, codeRefIcon, codeStateKey, codeStateSeverity, shortRef } from '../../utils/code-ref.util';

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

/** Option of a filter dropdown. */
interface FilterOption {
  value: string;
  label: string;
}

/** Filter value for links with no project. */
const NONE = '__none__';

/**
 * Shared listing of code links (Repositorios page and the package "Repositorios" tab): one row per
 * pull request, branch or commit (reference, name, branch, repository, state, tickets, date) and
 * its linked tickets below it (ticket, OpenProject project) in a tree table, with a kind selector,
 * search, filters (repository, state, project) and pagination. A click on a reference shows or
 * hides its tickets; a click on a ticket opens it. With `editable`, ticket rows offer edit and
 * unlink. Extra toolbar actions are projected with the `toolbar-end` attribute.
 */
@Component({
  selector: 'app-code-reference-table',
  standalone: true,
  imports: [
    DatePipe,
    FormsModule,
    ButtonDirective,
    IconField,
    InputIcon,
    InputText,
    Paginator,
    Select,
    SelectButton,
    Skeleton,
    Tag,
    TreeTableModule,
    NgIcon,
    TranslatePipe,
  ],
  viewProviders: [
    provideIcons({
      tablerExternalLink,
      tablerFilterOff,
      tablerFolder,
      tablerGitBranch,
      tablerGitCommit,
      tablerGitPullRequest,
      tablerPencil,
      tablerSearch,
      tablerTicket,
      tablerUnlink,
    }),
  ],
  host: { class: 'flex min-h-0 w-full flex-1 flex-col' },
  templateUrl: './code-reference-table.component.html',
})
export class CodeReferenceTableComponent {
  private readonly router = inject(Router);
  private readonly languageService = inject(LanguageService);

  readonly links = input.required<CodeLink[]>();
  readonly loading = input(false);
  /** Ticket rows offer edit and unlink. */
  readonly editable = input(false);
  /** Translation key shown when there are no links at all. */
  readonly emptyKey = input('repository.empty');

  readonly edit = output<CodeLink>();
  readonly unlink = output<CodeLink>();

  protected readonly query = signal('');
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());

  // Filters (null = all) and pagination of the references.
  protected readonly repoFilter = signal<string | null>(null);
  protected readonly stateFilter = signal<string | null>(null);
  protected readonly projectFilter = signal<string | null>(null);
  protected readonly first = signal(0);
  protected readonly rows = signal(25);
  protected readonly pageSizes = [10, 25, 50, 100];

  /** References per kind. */
  private readonly totals = computed<Record<CodeRefKind, number>>(() => {
    const links = this.links();
    const count = (kind: CodeRefKind) => new Set(links.filter((l) => l.kind === kind).map(referenceKey)).size;
    return { pr: count('pr'), branch: count('branch'), commit: count('commit') };
  });

  /** Kinds that have references, in display order. */
  private readonly availableKinds = computed(
    () => CODE_REF_KINDS.map((item) => item.kind).filter((kind) => this.totals()[kind] > 0),
    { equal: (a, b) => a.join() === b.join() }
  );

  /** Kept while it still has references; otherwise the first kind that has some. */
  protected readonly kind = linkedSignal<CodeRefKind[], CodeRefKind>({
    source: this.availableKinds,
    computation: (kinds, previous) =>
      previous && (kinds.includes(previous.value) || kinds.length === 0) ? previous.value : kinds[0] ?? 'pr',
  });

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

  protected readonly hasFilters = computed(
    () =>
      !!this.query().trim() || this.repoFilter() !== null || this.stateFilter() !== null || this.projectFilter() !== null
  );

  /** Links of the chosen kind. */
  private readonly kindLinks = computed(() => this.links().filter((link) => link.kind === this.kind()));

  protected readonly repoOptions = computed<FilterOption[]>(() =>
    distinctOptions(this.kindLinks().map((link) => `${link.workspace}/${link.repoSlug}`))
  );

  /** States present in the chosen kind (commits have none, so the filter is hidden for them). */
  protected readonly stateOptions = computed<FilterOption[]>(() => {
    this.languageService.currentLang();
    const states = new Set(this.kindLinks().map((link) => link.state).filter((state) => !!state && state !== 'SUPERSEDED'));
    return [...states].map((state) => ({ value: state, label: this.languageService.t(codeStateKey(state)) }));
  });

  protected readonly projectOptions = computed<FilterOption[]>(() => {
    this.languageService.currentLang();
    const links = this.kindLinks();
    const options = distinctOptions(links.map((link) => link.ticketProject).filter((project): project is string => !!project));
    if (links.some((link) => !link.ticketProject)) {
      options.push({ value: NONE, label: this.languageService.t('repository.filter.noProject') });
    }
    return options;
  });

  /**
   * References of the chosen kind matching the search and the filters, most recent first, each with
   * its tickets as children. Reference filters (repository, state) drop the whole reference; the
   * ticket filter (project) keeps only its matching tickets.
   */
  protected readonly nodes = computed<TreeNode<Row>[]>(() => {
    const needle = this.query().trim().toLowerCase().replace(/^#/, '');
    const expanded = this.expanded();
    const repo = this.repoFilter();
    const state = this.stateFilter();
    const project = this.projectFilter();

    const ticketMatches = (link: CodeLink) =>
      project === null || (project === NONE ? !link.ticketProject : link.ticketProject === project);

    const groups = new Map<string, CodeLink[]>();
    for (const link of this.kindLinks()) {
      const key = referenceKey(link);
      groups.set(key, [...(groups.get(key) ?? []), link]);
    }

    const result: TreeNode<Row>[] = [];
    for (const [key, group] of groups) {
      const first = group[0];
      if (repo !== null && `${first.workspace}/${first.repoSlug}` !== repo) continue;
      if (state !== null && first.state !== state) continue;
      const filtered = group.filter(ticketMatches);
      const referenceMatches = !needle || referenceText(first).includes(needle);
      const tickets = referenceMatches ? filtered : filtered.filter((link) => ticketText(link).includes(needle));
      if (tickets.length === 0) continue;
      result.push({
        key,
        data: { type: 'reference', link: first, ticketCount: group.length },
        // A search or the project filter narrowing its tickets opens the reference to show them.
        expanded:
          expanded.has(key) ||
          (!!needle && tickets.some((link) => ticketText(link).includes(needle))) ||
          tickets.length < group.length,
        leaf: false,
        children: tickets.map((link) => ({ key: `${key}#${link.ticketId}`, data: { type: 'ticket', link }, leaf: true })),
      });
    }
    return result.sort((a, b) => dateOf(b.data!.link) - dateOf(a.data!.link));
  });

  /** References of the current page. */
  protected readonly pageNodes = computed(() => this.nodes().slice(this.first(), this.first() + this.rows()));

  protected readonly iconOf = codeRefIcon;
  protected readonly shortRef = shortRef;
  protected readonly stateSeverity = codeStateSeverity;
  protected readonly stateKey = codeStateKey;

  constructor() {
    // Any change of kind, search or filter goes back to the first page.
    effect(() => {
      this.kind();
      this.query();
      this.repoFilter();
      this.stateFilter();
      this.projectFilter();
      untracked(() => this.first.set(0));
    });
    // Unlinking the last references of the last page moves back one page.
    effect(() => {
      const total = this.nodes().length;
      const first = untracked(this.first);
      if (first > 0 && first >= total) untracked(() => this.first.set(Math.max(0, first - this.rows())));
    });
  }

  protected onKindChange(kind: CodeRefKind | null): void {
    if (!kind || kind === this.kind()) return;
    this.kind.set(kind);
    // Repositories and states differ between kinds.
    this.repoFilter.set(null);
    this.stateFilter.set(null);
  }

  protected clearFilters(): void {
    this.query.set('');
    this.repoFilter.set(null);
    this.stateFilter.set(null);
    this.projectFilter.set(null);
  }

  protected onPage(event: PaginatorState): void {
    this.first.set(event.first ?? 0);
    this.rows.set(event.rows ?? this.rows());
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
      void this.router.navigate(['/dashboard/tickets', row.link.ticketId], {
        queryParams: { returnUrl: this.router.url },
      });
    }
  }

  protected onEdit(link: CodeLink, event: Event): void {
    event.stopPropagation();
    this.edit.emit(link);
  }

  protected onUnlink(link: CodeLink, event: Event): void {
    event.stopPropagation();
    this.unlink.emit(link);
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
}

function referenceKey(link: CodeLink): string {
  return `${link.workspace}/${link.repoSlug}/${link.kind}/${link.refId}`;
}

function referenceText(link: CodeLink): string {
  return [link.refId, link.title, link.workspace, link.repoSlug, link.sourceBranch, link.author].join(' ').toLowerCase();
}

/** Date of the reference (Bitbucket date, or when it was linked) for sorting. */
function dateOf(link: CodeLink): number {
  return Date.parse(link.refDate || link.createdAt) || 0;
}

function distinctOptions(values: string[]): FilterOption[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b)).map((value) => ({ value, label: value }));
}

function ticketText(link: CodeLink): string {
  return `${link.ticketId} ${link.ticketSubject ?? ''}`.toLowerCase();
}
