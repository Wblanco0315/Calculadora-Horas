import { Component, inject } from '@angular/core';
import { ButtonDirective } from 'primeng/button';
import { IconField } from 'primeng/iconfield';
import { InputIcon } from 'primeng/inputicon';
import { InputPassword } from 'primeng/inputpassword';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  tablerBrandBitbucket,
  tablerExternalLink,
  tablerEye,
  tablerEyeOff,
  tablerPlugConnected,
} from '@ng-icons/tabler-icons';
import { SetupService } from '../../services/setup.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';

/**
 * Settings tab for Bitbucket Cloud: Atlassian email, API token and workspace, plus a connection
 * test. The draft lives in `SetupService` and is saved with the rest of the settings.
 */
@Component({
  selector: 'app-bitbucket-section',
  standalone: true,
  imports: [ButtonDirective, IconField, InputIcon, InputPassword, InputText, Message, NgIcon, TranslatePipe],
  viewProviders: [
    provideIcons({ tablerBrandBitbucket, tablerExternalLink, tablerEye, tablerEyeOff, tablerPlugConnected }),
  ],
  templateUrl: './bitbucket-section.component.html',
})
export class BitbucketSectionComponent {
  protected readonly setup = inject(SetupService);
  protected mask = true;
}
