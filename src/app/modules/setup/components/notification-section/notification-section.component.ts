import { Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ToggleSwitch } from 'primeng/toggleswitch';
import { Checkbox } from 'primeng/checkbox';
import { ButtonDirective } from 'primeng/button';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { tablerBell, tablerBellRinging, tablerDeviceDesktop } from '@ng-icons/tabler-icons';
import { ALERT_REASONS, NotificationAlertService } from '../../../../core/services/notification-alert.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';

/**
 * Settings tab for system alerts of new OpenProject notifications. Changes apply and persist at
 * once (stored on this device), independently of the settings Save button.
 */
@Component({
  selector: 'app-notification-section',
  standalone: true,
  imports: [FormsModule, ToggleSwitch, Checkbox, ButtonDirective, NgIcon, TranslatePipe],
  viewProviders: [provideIcons({ tablerBell, tablerBellRinging, tablerDeviceDesktop })],
  templateUrl: './notification-section.component.html',
})
export class NotificationSectionComponent {
  private readonly alerts = inject(NotificationAlertService);
  private readonly toast = inject(NotificationService);

  protected readonly available = this.alerts.available;
  protected readonly reasons = ALERT_REASONS;
  protected readonly enabled = computed(() => this.alerts.preference().enabled);
  protected readonly selected = computed(() => this.alerts.preference().reasons);

  protected setEnabled(enabled: boolean): void {
    this.alerts.setPreference({ ...this.alerts.preference(), enabled });
  }

  protected setSelected(reasons: string[]): void {
    this.alerts.setPreference({ ...this.alerts.preference(), reasons });
  }

  protected async test(): Promise<void> {
    if (!(await this.alerts.test())) this.toast.warn('notification.alert.permissionDenied');
  }
}
