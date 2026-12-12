import { Component, input, output } from "@angular/core";
import {
  NoahButtonComponent,
  NoahDialogComponent,
  NoahFileUploadComponent,
  type NoahFileUploadItem,
} from "@dandy1103/ui";

@Component({
  selector: "app-work-item-image-upload",
  standalone: true,
  imports: [NoahButtonComponent, NoahDialogComponent, NoahFileUploadComponent],
  templateUrl: "./work-item-image-upload.component.html",
  host: { class: "u-block" },
})
export class WorkItemImageUploadComponent {
  readonly imageUploadOpen = input.required<boolean>();
  readonly imageUploadDraft = input.required<readonly NoahFileUploadItem[]>();
  readonly previewUrl = input.required<string>();

  readonly closed = output<void>();
  readonly filesSelected = output<File[]>();
  readonly removed = output<number>();
  readonly completed = output<void>();
}
