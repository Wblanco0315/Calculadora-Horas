import { Injectable } from '@angular/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  BitbucketConfig,
  BitbucketConnectionTest,
  BitbucketRepository,
  BitbucketWorkspace,
  PullRequest,
} from '../../interfaces/bitbucket.interface';

/**
 * Bitbucket Cloud through the Tauri backend (desktop only): saved credentials, connection test,
 * the account's workspaces, their repositories and pull request search. Errors are the backend's
 * stable codes.
 */
@Injectable({ providedIn: 'root' })
export class BitbucketApiService {
  readonly isAvailable = isTauri();

  /** Workspaces and repositories, loaded once per session (cleared when the credentials change). */
  private workspaceCache: Promise<BitbucketWorkspace[]> | null = null;
  private readonly repositoryCache = new Map<string, Promise<BitbucketRepository[]>>();

  getConfig(): Promise<BitbucketConfig | null> {
    return invoke<BitbucketConfig | null>('get_bitbucket_config');
  }

  async saveConfig(config: BitbucketConfig): Promise<void> {
    await invoke('save_bitbucket_config', { config });
    this.workspaceCache = null;
    this.repositoryCache.clear();
  }

  /** Tests the given credentials without saving them. */
  testConnection(config: BitbucketConfig): Promise<BitbucketConnectionTest> {
    return invoke<BitbucketConnectionTest>('test_bitbucket_connection', { config });
  }

  /** Workspaces the saved account can access. */
  getWorkspaces(): Promise<BitbucketWorkspace[]> {
    this.workspaceCache ??= invoke<BitbucketWorkspace[]>('get_bitbucket_workspaces').catch((error) => {
      this.workspaceCache = null;
      throw error;
    });
    return this.workspaceCache;
  }

  getRepositories(workspace: string): Promise<BitbucketRepository[]> {
    let repositories = this.repositoryCache.get(workspace);
    if (!repositories) {
      repositories = invoke<BitbucketRepository[]>('get_bitbucket_repositories', { workspace }).catch((error) => {
        this.repositoryCache.delete(workspace);
        throw error;
      });
      this.repositoryCache.set(workspace, repositories);
    }
    return repositories;
  }

  searchPullRequests(workspace: string, repoSlug: string, query: string): Promise<PullRequest[]> {
    return invoke<PullRequest[]>('search_pull_requests', { workspace, repoSlug, query });
  }

  /** PRs of the repo that mention the ticket number and are not linked to it yet. */
  getSuggestions(ticketId: number, workspace: string, repoSlug: string): Promise<PullRequest[]> {
    return invoke<PullRequest[]>('get_pr_link_suggestions', { ticketId, workspace, repoSlug });
  }
}
