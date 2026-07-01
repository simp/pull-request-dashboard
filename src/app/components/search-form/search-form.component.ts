import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'app-search-form',
  imports: [],
  templateUrl: './search-form.component.html',
  styleUrls: ['./search-form.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchFormComponent {
  organization = input('');
  token = input('');
  notesRepo = input('');
  isLoading = input(false);
  formValid = input(false);

  organizationChange = output<string>();
  tokenChange = output<string>();
  notesRepoChange = output<string>();
  searchTriggered = output<void>();

  onOrganizationChange(event: Event): void {
    this.organizationChange.emit((event.target as HTMLInputElement).value);
  }

  onTokenChange(event: Event): void {
    this.tokenChange.emit((event.target as HTMLInputElement).value);
  }

  onNotesRepoChange(event: Event): void {
    this.notesRepoChange.emit((event.target as HTMLInputElement).value);
  }

  onSearch(): void {
    this.searchTriggered.emit();
  }
}
