import { Component, effect, inject, OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { openUrl } from '@tauri-apps/plugin-opener';
import { StorageService } from './core/services/storage.service';
import { ThemeService } from './core/services/theme.service';
import { UpdateService } from './core/services/update.service';
import { WindowService } from './core/window/window.service';
import { McpActionService } from './core/services/mcp-action.service';
import { McpCompatibilityService } from './core/services/mcp-compatibility.service';
import { NotificationAlertService } from './core/services/notification-alert.service';
import { hideAppLoader } from './core/utils/app-loader.util';
import { UpdateDialogComponent } from './shared/components/update-dialog/update-dialog.component';
import { McpUpdateDialogComponent } from './shared/components/mcp-update-dialog/mcp-update-dialog.component';
import { WindowTransitionComponent } from './shared/components/window-transition/window-transition.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, UpdateDialogComponent, McpUpdateDialogComponent, WindowTransitionComponent],
  host: { '(document:click)': 'onDocumentClick($event)' },
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit {
  private readonly storageService = inject(StorageService);
  private readonly themeService = inject(ThemeService);
  private readonly updateService = inject(UpdateService);
  private readonly windowService = inject(WindowService);
  private readonly mcpActionService = inject(McpActionService);
  private readonly mcpCompatibilityService = inject(McpCompatibilityService);
  private readonly notificationAlertService = inject(NotificationAlertService);

  async ngOnInit(): Promise<void> {
    try {
      const config = await this.storageService.loadConfig();
      this.themeService.setTheme(config.theme_mode || 'system');
      this.themeService.setPrimaryColor(config.primary_color || 'cyan');

      if (!config.is_configured) {
        await this.windowService.maximize();
      } else {
        await this.windowService.restoreWindow();
      }
      // Interface actions requested by the PocketProject MCP (open views, tickets, comment drafts).
      this.mcpActionService.start();
      // Warns with a dialog when this app version requires a newer pocketproject-mcp.
      this.mcpCompatibilityService.start();
      // Unread OpenProject notifications (sidebar badge) and system alerts for new ones.
      if (config.is_configured) this.notificationAlertService.start();
    } finally {
      // The index.html loader covers the boot, the config load and the window placement.
      hideAppLoader();
    }

    // Check for updates in the background on startup
    this.updateService.checkForUpdates(true).catch((err) => {
      console.warn('Silent update check failed:', err);
    });
  }

  protected isLoaded: boolean = false;

  constructor() {
    effect(() => {
      this.isLoaded = true;
    });
  }

  /** Intercepts external hyperlinks anywhere in the app (e.g. OpenProject HTML descriptions/comments) and opens them in the system browser. */
  protected onDocumentClick(event: MouseEvent): void {
    if (event.defaultPrevented) return;
    const anchor = (event.target as HTMLElement | null)?.closest('a[href]');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    if (!/^(https?:|mailto:)/i.test(href)) return;
    event.preventDefault();
    openUrl(href).catch(() => window.open(href, '_blank', 'noopener'));
  }
}
