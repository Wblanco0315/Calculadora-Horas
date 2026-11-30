import { Component, computed, effect, inject, input, linkedSignal, output, resource, signal, untracked } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Dialog } from 'primeng/dialog';
import { ButtonDirective } from 'primeng/button';
import { InputNumber } from 'primeng/inputnumber';
import { Select } from 'primeng/select';
import { SelectButton } from 'primeng/selectbutton';
import { AutoComplete, AutoCompleteCompleteEvent } from 'primeng/autocomplete';
import { Tag } from 'primeng/tag';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerBrandBitbucket,
  tablerGitBranch,
  tablerGitCommit,
  tablerGitPullRequest,
  tablerLink,
  tablerLoader2,
  tablerTicket,
} from '@ng-icons/tabler-icons';
import { CodeLink, CodeLinkFormRequest } from '../../interfaces/code-link.interface';
import { CodeLinkApiService } from '../../services/code-link-api.service';
import { WorkNodeState } from '../../services/work-node.state';
import { BitbucketApiService } from '../../../../core/services/bitbucket/bitbucket-api.service';
import { WorkPackageApiService } from '../../../../core/services/openproject/work-package-api.service';
import { CodeRef, CodeRefKind } from '../../../../core/interfaces/bitbucket.interface';
import { LanguageService } from '../../../../core/services/language.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { CODE_REF_KINDS, codeRefIcon, codeStateKey, codeStateSeverity, shortRef } from '../../utils/code-ref.util';

/** Last workspace, repository and kind used, to start the next link there. */
const LAST_CHOICE_KEY = 'pocketproject_last_pr_repo';

interface LastChoice {
  workspace: string;
  repoSlug: string | null;
  kind?: CodeRefKind;
}

function readLastChoice(): LastChoice | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_CHOICE_KEY) ?? 'null');
    return value && typeof value.workspace === 'string' ? value : null;
  } catch {
    return null;
  }
}

function storeLastChoice(value: LastChoice): void {
  localStorage.setItem(LAST_CHOICE_KEY, JSON.stringify(value));
}

/** Ticket lookup when the ticket is typed (form opened from a package). */
type TicketLookup = 'idle' | 'loading' | 'found' | 'missing';

/**
 * Links a ticket to a Bitbucket pull request, branch or commit. Opened from a package (ticket
 * typed, package fixed) or from a ticket (ticket fixed, package optional). The workspace is picked
 * first, then the repository and the kind; references are searched per repository and those that
 * mention the ticket number are offered as suggestions.
 */
@Component({
  selector: 'app-code-link-form',
  standalone: true,
  imports: [
    DatePipe,
    NgTemplateOutlet,
    FormsModule,
    Dialog,
    ButtonDirective,
    InputNumber,
    Select,
    SelectButton,
    AutoComplete,
    Tag,
    NgIcon,
    TranslatePipe,
  ],
  viewProviders: [
    provideIcons({
      tablerBrandBitbucket,
      tablerGitBranch,
      tablerGitCommit,
      tablerGitPullRequest,
      tablerLink,
      tablerLoader2,
      tablerTicket,
    }),
  ],
  templateUrl: './code-link-form.component.html',
})
export class CodeLinkFormComponent {
  private readonly api = inject(CodeLinkApiService);
  private readonly bitbucketApi = inject(BitbucketApiService);
  private readonly workPackageApi = inject(WorkPackageApiService);
  private readonly languageService = inject(LanguageService);
  protected readonly workState = inject(WorkNodeState);

  /** Open request; the dialog is visible while it is set. */
  readonly request = input<CodeLinkFormRequest | null>(null);
  readonly closed = output<void>();
  readonly linked = output<CodeLink>();

  protected readonly ticketFixed = computed(() => this.request()?.ticketId != null);
  /** The package can only be chosen when the form is opened from a ticket. */
  protected readonly nodeSelectable = computed(() => this.ticketFixed() && !this.request()?.workNodeId);

  protected readonly ticketId = linkedSignal<number | null>(() => this.request()?.ticketId ?? null);
  protected readonly ticketSubject = linkedSignal<string | null>(() => this.request()?.ticketSubject ?? null);
  protected readonly ticketLookup = linkedSignal<TicketLookup>(() => (this.request()?.ticketId != null ? 'found' : 'idle'));
  protected readonly workNodeId = linkedSignal<string | null>(() => this.request()?.workNodeId ?? null);
  /** Start on the last workspace, repository and kind used. */
  protected readonly workspace = linkedSignal<CodeLinkFormRequest | null, string | null>({
    source: this.request,
    computation: (request) => (request ? readLastChoice()?.workspace ?? null : null),
  });
  protected readonly repoSlug = linkedSignal<CodeLinkFormRequest | null, string | null>({
    source: this.request,
    computation: (request) => (request ? readLastChoice()?.repoSlug ?? null : null),
  });
  protected readonly kind = linkedSignal<CodeLinkFormRequest | null, CodeRefKind>({
    source: this.request,
    computation: () => readLastChoice()?.kind ?? 'pr',
  });
  protected readonly selected = linkedSignal<CodeLinkFormRequest | null, CodeRef | null>({
    source: this.request,
    computation: () => null,
  });
  protected readonly results = signal<CodeRef[]>([]);
  protected readonly isSaving = signal(false);

  protected readonly kindOptions = computed(() => {
    this.languageService.currentLang();
    return CODE_REF_KINDS.map((item) => ({ ...item, text: this.languageService.t(item.label) }));
  });

  protected readonly searchPlaceholder = computed(() => `work.code.searchPlaceholder.${this.kind()}`);

  protected readonly workspaces = resource({
    params: () => (this.request() ? true : undefined),
    loader: () => this.bitbucketApi.getWorkspaces(),
  });

  protected readonly workspaceOptions = computed(() =>
    (this.workspaces.hasValue() ? this.workspaces.value() : []).map((ws) => ({ label: ws.name, value: ws.slug }))
  );

  protected readonly repositories = resource({
    params: () => {
      // Waits for the workspace list, so a failed login reports one error instead of two.
      const workspace = this.workspace();
      return this.request() && workspace && this.workspaces.hasValue() ? { workspace } : undefined;
    },
    loader: ({ params }) => this.bitbucketApi.getRepositories(params.workspace),
  });

  protected readonly repositoryOptions = computed(() =>
    (this.repositories.hasValue() ? this.repositories.value() : []).map((repo) => ({ label: repo.name, value: repo.slug }))
  );

  /** References of the chosen kind that mention the ticket number and are not linked yet. */
  protected readonly suggestions = resource({
    params: () => {
      const ticketId = this.ticketId();
      const workspace = this.workspace();
      const repoSlug = this.repoSlug();
      const kind = this.kind();
      return this.request() && ticketId && workspace && repoSlug && this.ticketLookup() === 'found'
        ? { ticketId, workspace, repoSlug, kind }
        : undefined;
    },
    loader: ({ params }) => this.bitbucketApi.getSuggestions(params.ticketId, params.workspace, params.repoSlug, params.kind),
  });

  /** Packages as `Parent / Child` paths for the optional package selector. */
  protected readonly packageOptions = computed(() =>
    this.workState
      .tree()
      .nodes.filter((node) => !node.archived)
      .map((node) => ({
        value: node.id,
        label: [...this.workState.ancestorsOf(node), node].map((n) => n.name).join(' / '),
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
  );

  protected readonly canSave = computed(
    () =>
      !!this.ticketId() &&
      this.ticketLookup() === 'found' &&
      !!this.workspace() &&
      !!this.repoSlug() &&
      !!this.selected() &&
      !this.isSaving()
  );

  protected readonly iconOf = codeRefIcon;
  protected readonly shortRef = shortRef;
  protected readonly stateSeverity = codeStateSeverity;
  protected readonly stateKey = codeStateKey;

  constructor() {
    // The package list comes from the work tree, which is only loaded by the Paquetes page.
    effect(() => {
      if (this.nodeSelectable() && this.workState.isAvailable && !this.workState.isLoaded()) {
        void this.workState.load();
      }
    });
    // Keep the remembered workspace only if the account still has it; a single one is picked.
    effect(() => {
      if (!this.workspaces.hasValue()) return;
      const available = this.workspaces.value();
      const current = untracked(this.workspace);
      if (current && available.some((ws) => ws.slug === current)) return;
      untracked(() => this.onWorkspaceChange(available.length === 1 ? available[0].slug : null));
    });
    effect(() => {
      const error = this.workspaces.error();
      if (error) this.api.notifyError('workspaces', error);
    });
    effect(() => {
      const error = this.repositories.error();
      if (error) this.api.notifyError('repositories', error);
    });
    // Suggestions are a convenience: a failure is only logged.
    effect(() => {
      const error = this.suggestions.error();
      if (error) this.api.logError('suggestions', error);
    });
  }

  protected close(): void {
    this.results.set([]);
    this.closed.emit();
  }

  protected onTicketChange(value: number | null): void {
    this.ticketId.set(value);
    this.ticketSubject.set(null);
    this.ticketLookup.set('idle');
    this.selected.set(null);
  }

  /** Validates the typed ticket against OpenProject and keeps its subject. */
  protected async lookupTicket(): Promise<void> {
    const id = this.ticketId();
    if (this.ticketFixed() || !id || this.ticketLookup() === 'loading') return;
    this.ticketLookup.set('loading');
    try {
      const info = await this.workPackageApi.getTicketInfo(String(id));
      if (this.ticketId() !== id) return;
      this.ticketSubject.set(info.subject ?? null);
      this.ticketLookup.set(info.success ? 'found' : 'missing');
    } catch {
      if (this.ticketId() === id) this.ticketLookup.set('missing');
    }
  }

  protected onWorkspaceChange(workspace: string | null): void {
    if (workspace === this.workspace()) return;
    this.workspace.set(workspace);
    this.onRepoChange(null);
  }

  protected onRepoChange(slug: string | null): void {
    this.repoSlug.set(slug);
    this.resetSelection();
  }

  protected onKindChange(kind: CodeRefKind | null): void {
    if (!kind || kind === this.kind()) return;
    this.kind.set(kind);
    this.resetSelection();
  }

  protected async search(event: AutoCompleteCompleteEvent): Promise<void> {
    const workspace = this.workspace();
    const repoSlug = this.repoSlug();
    if (!workspace || !repoSlug) return;
    const kind = this.kind();
    try {
      const found = await this.bitbucketApi.searchRefs(workspace, repoSlug, kind, event.query ?? '');
      if (kind === this.kind()) this.results.set(found);
    } catch (error) {
      this.results.set([]);
      this.api.notifyError('search', error);
    }
  }

  protected async save(): Promise<void> {
    const ticketId = this.ticketId();
    const workspace = this.workspace();
    const repoSlug = this.repoSlug();
    const selected = this.selected();
    if (!this.canSave() || !ticketId || !workspace || !repoSlug || !selected) return;
    this.isSaving.set(true);
    try {
      const link = await this.api.link({
        kind: selected.kind,
        ticketId,
        ticketSubject: this.ticketSubject(),
        workspace,
        repoSlug,
        refId: selected.refId,
        workNodeId: this.workNodeId(),
      });
      this.linked.emit(link);
      this.close();
    } catch (error) {
      this.api.notifyError('link', error);
    } finally {
      this.isSaving.set(false);
    }
  }

  private resetSelection(): void {
    this.selected.set(null);
    this.results.set([]);
    const workspace = this.workspace();
    if (workspace) storeLastChoice({ workspace, repoSlug: this.repoSlug(), kind: this.kind() });
  }
}
