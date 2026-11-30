import { Injectable } from '@angular/core';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  BitbucketConfig,
  BitbucketConnectionTest,
  BitbucketRepository,
  PullRequest,
} from '../../interfaces/bitbucket.interface';

/**
 * Bitbucket Cloud through the Tauri backend (desktop only): saved credentials, connection test,
 * workspace repositories and pull request search. Errors are the backend's stable codes.
 */
@Injectable({ providedIn: 'root' })
export class BitbucketApiService {
  readonly isAvailable = isTauri();

  /** Workspace repositories, loaded once per session (cleared when the config changes). */
  private repositoryCache: Promise<BitbucketRepository[]> | null = null;

  getConfig(): Promise<BitbucketConfig | null> {
    return invoke<BitbucketConfig | null>('get_bitbucket_config');
  }

  async saveConfig(config: BitbucketConfig): Promise<void> {
    await invoke('save_bitbucket_config', { config });
    this.repositoryCache = null;
  }

  /** Tests the given credentials without saving them. */
  testConnection(config: BitbucketConfig): Promise<BitbucketConnectionTest> {
    return invoke<BitbucketConnectionTest>('test_bitbucket_connection', { config });
  }

  getRepositories(): Promise<BitbucketRepository[]> {
    this.repositoryCache ??= invoke<BitbucketRepository[]>('get_bitbucket_repositories').catch((error) => {
      this.repositoryCache = null;
      throw error;
    });
    return this.repositoryCache;
  }

  searchPullRequests(repoSlug: string, query: string): Promise<PullRequest[]> {
    return invoke<PullRequest[]>('search_pull_requests', { repoSlug, query });
  }

  /** PRs of the repo that mention the ticket number and are not linked to it yet. */
  getSuggestions(ticketId: number, repoSlug: string): Promise<PullRequest[]> {
    return invoke<PullRequest[]>('get_pr_link_suggestions', { ticketId, repoSlug });
  }
}
