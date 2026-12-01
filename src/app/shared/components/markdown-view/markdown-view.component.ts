import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, input } from '@angular/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { marked } from 'marked';

/**
 * Renders Markdown (GFM, single line breaks kept) as HTML. Angular sanitizes the result bound to
 * `innerHTML`, so scripts and event handlers are dropped. Links open in the system browser instead
 * of navigating the app window.
 */
@Component({
  selector: 'app-markdown-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: { class: 'markdown-view block', '(click)': 'onClick($event)' },
  template: `<div [innerHTML]="html()"></div>`,
  styleUrl: './markdown-view.component.css',
})
export class MarkdownViewComponent {
  readonly text = input<string | null | undefined>('');

  protected readonly html = computed(() =>
    marked.parse(this.text() ?? '', { gfm: true, breaks: true, async: false })
  );

  protected onClick(event: MouseEvent): void {
    const anchor = (event.target as HTMLElement | null)?.closest('a[href]');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    if (!/^(https?:|mailto:)/i.test(href)) return;
    event.preventDefault();
    openUrl(href).catch(() => window.open(href, '_blank', 'noopener'));
  }
}
