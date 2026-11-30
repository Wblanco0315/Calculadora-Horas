import { Component, computed, input } from '@angular/core';
import { CodeLinkType } from '../../interfaces/code-link.interface';
import { workNodeColor } from '../../utils/work-node-style.util';

/** Link type label tinted with its color (same look as the tag chips). */
@Component({
  selector: 'app-code-link-type-chip',
  standalone: true,
  template: `
    <span
      class="inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-4 font-medium text-slate-800 dark:text-zinc-100"
      [style.border-color]="color()"
      [style.background-color]="background()"
      [title]="type().name"
    >
      <span class="size-1.5 shrink-0 rounded-full" [style.background-color]="color()"></span>
      <span class="truncate">{{ type().name }}</span>
    </span>
  `,
})
export class CodeLinkTypeChipComponent {
  readonly type = input.required<CodeLinkType>();

  protected readonly color = computed(() => workNodeColor(this.type().color));
  protected readonly background = computed(() => `${this.color()}14`);
}
