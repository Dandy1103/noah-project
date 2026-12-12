import { Component, EventEmitter, Input, Output } from "@angular/core";
import {
  NoahButtonComponent,
  NoahDatePickerComponent,
  NoahDialogComponent,
  NoahInputComponent,
  NoahSelectComponent,
  NoahSuggestMenuComponent,
  type NoahSelectOption,
} from "@dandy1103/ui";
import type { ProjectMemberOption } from "../../../core/project-api.service";
import { CreateProjectDraft } from "../../../core/project-workspace.model";

@Component({
  selector: "app-create-project-dialog",
  standalone: true,
  imports: [
    NoahButtonComponent,
    NoahDatePickerComponent,
    NoahDialogComponent,
    NoahInputComponent,
    NoahSelectComponent,
    NoahSuggestMenuComponent,
  ],
  templateUrl: "./create-project-dialog.component.html",
})
export class CreateProjectDialogComponent {
  @Input() open = false;
  @Input() saving = false;
  @Input() apiError = "";
  @Input() memberOptions: readonly ProjectMemberOption[] = [];
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly projectCreated = new EventEmitter<CreateProjectDraft>();

  readonly templateOptions: readonly NoahSelectOption[] = [
    {
      value: "standard-kanban",
      label: "標準看板：未分類 / 進行中 / 測試中 / 已完成",
    },
    { value: "blank", label: "空白專案" },
  ];
  name = "";
  slug = "";
  description = "";
  startDate = "";
  endDate = "";
  templateId: CreateProjectDraft["templateId"] = "standard-kanban";
  memberIds: string[] = [];
  submitted = false;
  private slugTouched = false;

  get nameError(): string {
    if (!this.submitted) return "";
    const length = this.name.trim().length;
    if (!length) return "請輸入專案名稱";
    return length < 2 || length > 50 ? "專案名稱須為 2～50 字" : "";
  }

  get slugError(): string {
    if (!this.submitted) return "";
    const slug = this.slug.trim();
    if (!slug) return "請輸入專案代號";
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
      ? ""
      : "僅可使用小寫英數字與連字號";
  }

  get dateError(): string {
    if (!this.submitted || !this.startDate || !this.endDate) return "";
    return this.endDate < this.startDate ? "結束日期不可早於開始日期" : "";
  }

  closeDialog(): void {
    this.resetForm();
    this.closed.emit();
  }

  updateName(event: Event): void {
    this.name = this.readInputValue(event);
    if (!this.slugTouched) this.slug = this.slugify(this.name);
  }

  updateSlug(event: Event): void {
    this.slugTouched = true;
    this.slug = this.readInputValue(event).toLowerCase();
  }

  updateDescription(event: Event): void {
    this.description = this.readInputValue(event);
  }

  updateTemplate(templateId: string): void {
    if (templateId === "standard-kanban" || templateId === "blank")
      this.templateId = templateId;
  }

  updateMembers(memberIds: readonly string[]): void {
    this.memberIds = [...memberIds];
  }

  handleFormSubmit(event: Event): void {
    event.preventDefault();
    this.submitProject();
  }

  submitProject(): void {
    this.submitted = true;
    if (this.nameError || this.slugError || this.dateError) return;
    this.projectCreated.emit({
      name: this.name.trim(),
      slug: this.slug.trim(),
      description: this.description.trim(),
      startDate: this.startDate,
      endDate: this.endDate,
      templateId: this.templateId,
      members: this.memberIds.map((userId) => ({
        userId,
        role: "MEMBER" as const,
      })),
    });
  }

  private resetForm(): void {
    this.name = "";
    this.slug = "";
    this.description = "";
    this.startDate = "";
    this.endDate = "";
    this.templateId = "standard-kanban";
    this.memberIds = [];
    this.submitted = false;
    this.slugTouched = false;
  }

  private slugify(value: string): string {
    const slug = value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
      .replace(/[\u4e00-\u9fff]/g, "")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50);
    return slug || (value.trim() ? "project" : "");
  }

  private readInputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
      ? target.value
      : "";
  }
}
