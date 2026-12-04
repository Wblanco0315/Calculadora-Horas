import { Component, computed, input } from '@angular/core';
import { ResolvedTag } from '../../interfaces/work-node.interface';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { workNodeColor } from '../../utils/work-node-style.util';

/** `Category: value` chip tinted with the category color; inherited tags render dashed. */
@Component({
  selector: 'app-tag-chip',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <span
      class="inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-4 font-medium"
      [class.border-dashed]="tag().inherited"
      [class.opacity-75]="tag().inherited"
      [style.border-color]="color()"
      [style.background-color]="background()"
      [title]="tag().inherited ? ('work.inheritedTag' | translate) : ''"
    >
      <span class="size-1.5 shrink-0 rounded-full" [style.background-color]="color()"></span>
      <span class="text-slate-500 dark:text-zinc-400 truncate">{{ tag().categoryName }}:</span>
      <span class="text-slate-800 dark:text-zinc-100 truncate">{{ tag().value }}</span>
    </span>
  `,
})
export class TagChipComponent {
  readonly tag = input.required<ResolvedTag>();

  protected readonly color = computed(() => workNodeColor(this.tag().color));
  protected readonly background = computed(() => `${this.color()}14`);
}
