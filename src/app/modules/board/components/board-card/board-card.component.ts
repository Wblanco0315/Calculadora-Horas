import { Component, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Select } from 'primeng/select';
import { Avatar } from 'primeng/avatar';
import { Skeleton } from 'primeng/skeleton';
import { WorkPackageApiService } from '../../../../core/services/openproject/work-package-api.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { withCurrentStatus } from '../../../../core/utils/status-option.util';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { BoardWorkPackageCard, StatusOption } from '../../../../core/interfaces/openproject.interface';

@Component({
  selector: 'app-board-card',
  standalone: true,
  imports: [CommonModule, FormsModule, Select, Avatar, Skeleton, TranslatePipe],
  host: {
    class: 'block shrink-0',
  },
  templateUrl: './board-card.component.html',
  styleUrl: './board-card.component.css',
})
export class BoardCardComponent {
  private readonly workPackageApi = inject(WorkPackageApiService);
  private readonly notification = inject(NotificationService);

  readonly card = input.required<BoardWorkPackageCard>();
  readonly statuses = input<StatusOption[]>([]);
  readonly fallbackProjectName = input<string>('');

  readonly cardClick = output<BoardWorkPackageCard>();
  readonly statusChange = output<{ card: BoardWorkPackageCard; statusId: string }>();

  private readonly statusSelect = viewChild(Select);

  readonly isLoadingStatuses = signal<boolean>(false);
  /** Statuses allowed from the current one; asked to OpenProject when the pointer reaches the select. */
  private readonly allowedStatuses = linkedSignal<string | undefined, StatusOption[] | null>({
    source: () => this.card().statusId ?? undefined,
    computation: () => null,
  });
  readonly statusOptions = computed(() => {
    const { statusId, statusName, statusColor } = this.card();
    return withCurrentStatus(this.allowedStatuses(), { id: statusId, name: statusName, color: statusColor });
  });

  readonly projectLabel = computed(() => {
    return (this.card().projectName || this.fallbackProjectName() || '').toUpperCase();
  });

  readonly resolvedStatusColor = computed(() => {
    const direct = this.card().statusColor;
    if (direct) return direct;
    const statusId = this.card().statusId;
    if (statusId) {
      const matched = this.statuses().find((s) => s.id === statusId);
      if (matched?.color) return matched.color;
    }
    return 'var(--p-primary-500)';
  });

  readonly resolvedStatusTextColor = computed(() => getContrastingTextColor(this.resolvedStatusColor()));

  readonly resolvedTypeColor = computed(() => {
    if (this.card().typeColor) return this.card().typeColor!;
    const type = (this.card().typeName || '').toLowerCase();
    if (type.includes('bug') || type.includes('error') || type.includes('incidencia')) {
      return '#f43f5e';
    }
    return '#38bdf8';
  });

  readonly assigneeInitials = computed(() => {
    const name = (this.card().assigneeName || '').trim();
    if (!name) return '';
    const parts = name.split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.substring(0, 2).toUpperCase();
  });

  readonly avatarBgColor = computed(() => {
    const name = this.card().assigneeName || '';
    const palette = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6'];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return palette[Math.abs(hash) % palette.length];
  });

  readonly isOverdue = computed(() => {
    const due = this.card().dueDate;
    if (!due) return false;
    const today = new Date().toISOString().slice(0, 10);
    return due < today;
  });

  formatShortDate(isoDate: string): string {
    const parts = isoDate.split('-');
    if (parts.length !== 3) return isoDate;
    const months = ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sep.', 'oct.', 'nov.', 'dic.'];
    const monthIdx = parseInt(parts[1], 10) - 1;
    const monthLabel = months[monthIdx] ?? parts[1];
    return `${monthLabel} ${parts[2]}, ${parts[0]}`;
  }

  /** The status select does not stop the click, so that other open menus can close. */
  onCardClick(event: MouseEvent): void {
    if ((event.target as Element).closest('[data-card-status]')) return;
    this.cardClick.emit(this.card());
  }

  async loadAllowedStatuses(): Promise<void> {
    if (this.allowedStatuses() || this.isLoadingStatuses()) return;
    const { id, statusId, lockVersion } = this.card();
    this.isLoadingStatuses.set(true);
    try {
      const allowed = await this.workPackageApi.getAllowedStatuses(String(id), lockVersion);
      if (this.card().id !== id || this.card().statusId !== statusId) return;
      this.allowedStatuses.set(allowed);
      if (!allowed && this.statusSelect()?.overlayVisible()) {
        this.notification.error('toast.statusLoadFailed');
      }
    } finally {
      this.isLoadingStatuses.set(false);
    }
  }

  onStatusSelected(statusId: string): void {
    if (!statusId || statusId === this.card().statusId) return;
    this.statusChange.emit({ card: this.card(), statusId });
  }
}

function getContrastingTextColor(color: string): string {
  const normalizedColor = color.trim();
  const hexMatch = normalizedColor.match(/^#([\da-f]{3}|[\da-f]{6})$/i);
  const rgbMatch = normalizedColor.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
  let channels: number[] | null = null;

  if (hexMatch) {
    const hex = hexMatch[1];
    const expandedHex = hex.length === 3 ? hex.split('').map((digit) => digit + digit).join('') : hex;
    channels = [0, 2, 4].map((index) => Number.parseInt(expandedHex.slice(index, index + 2), 16));
  } else if (rgbMatch) {
    channels = rgbMatch.slice(1).map((channel) => Number(channel));
  }

  if (!channels) return '#ffffff';

  const [red, green, blue] = channels.map((channel) => {
    const value = Math.min(255, Math.max(0, channel)) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const lightContrast = 1.05 / (luminance + 0.05);
  const darkContrast = (luminance + 0.05) / 0.058;

  return lightContrast >= darkContrast ? '#ffffff' : '#111827';
}
