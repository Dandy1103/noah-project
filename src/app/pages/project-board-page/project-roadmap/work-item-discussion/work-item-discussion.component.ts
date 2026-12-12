import {
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from "@angular/core";
import {
  NoahButtonComponent,
  NoahInputComponent,
  NoahSuggestMenuComponent,
  type NoahSelectOption,
} from "@dandy1103/ui";
import type { WorkItem } from "../../../../core/project-workspace.model";

interface CommentSegment {
  text: string;
  mention: boolean;
}

@Component({
  selector: "app-work-item-discussion",
  standalone: true,
  imports: [NoahButtonComponent, NoahInputComponent, NoahSuggestMenuComponent],
  templateUrl: "./work-item-discussion.component.html",
  host: { class: "u-block" },
})
export class WorkItemDiscussionComponent {
  readonly item = input.required<WorkItem>();
  readonly createdDateLabel = input.required<string>();
  readonly assignableMemberOptions =
    input.required<readonly NoahSelectOption[]>();
  readonly commentSubmitted = output<{
    workItemId: string;
    content: string;
    mentions: string[];
  }>();

  readonly editorComments = computed(() => this.item().comments ?? []);
  readonly editorHistory = computed(() => this.item().history ?? []);
  private readonly workItemId = computed(() => this.item().id);

  readonly editorFeedTab = linkedSignal({
    source: this.workItemId,
    computation: (): "comments" | "activity" => "comments",
  });
  readonly commentDraft = linkedSignal({
    source: this.workItemId,
    computation: () => "",
  });

  commentSegments(content: string): CommentSegment[] {
    const members = this.assignableMemberOptions()
      .map((option) => option.value)
      .sort((left, right) => right.length - left.length);
    if (!members.length) return [{ text: content, mention: false }];
    const pattern = new RegExp(
      `@(?:${members.map((name) => this.escapeRegExp(name)).join("|")})`,
      "g",
    );
    const segments: CommentSegment[] = [];
    let lastIndex = 0;
    for (const match of content.matchAll(pattern)) {
      const start = match.index ?? 0;
      if (start > lastIndex) {
        segments.push({
          text: content.slice(lastIndex, start),
          mention: false,
        });
      }
      segments.push({ text: match[0], mention: true });
      lastIndex = start + match[0].length;
    }
    if (lastIndex < content.length) {
      segments.push({ text: content.slice(lastIndex), mention: false });
    }
    return segments.length ? segments : [{ text: content, mention: false }];
  }

  changeEditorFeedTab(tab: "comments" | "activity"): void {
    this.editorFeedTab.set(tab);
  }

  updateCommentDraft(event: Event): void {
    this.commentDraft.set(this.readInputValue(event));
  }

  insertCommentMention(member: string): void {
    const name = member.trim();
    if (!name) return;
    const current = this.commentDraft();
    const prefix =
      !current || current.endsWith(" ") || current.endsWith("\n") ? "" : " ";
    this.commentDraft.set(`${current}${prefix}@${name} `);
  }

  submitComment(): void {
    const workItemId = this.item().id;
    const content = this.commentDraft().trim();
    if (!content) return;
    this.commentSubmitted.emit({
      workItemId,
      content,
      mentions: this.extractMentions(content),
    });
    this.clearCommentDraft();
  }

  clearCommentDraft(): void {
    this.commentDraft.set("");
  }

  submitCommentOnEnter(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;
    if (
      keyboardEvent.key !== "Enter" ||
      keyboardEvent.shiftKey ||
      keyboardEvent.isComposing
    )
      return;
    keyboardEvent.preventDefault();
    this.submitComment();
  }

  private extractMentions(content: string): string[] {
    const members = this.assignableMemberOptions().map(
      (option) => option.value,
    );
    return members.filter((name) => content.includes(`@${name}`));
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  private readInputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement
      ? target.value
      : "";
  }
}
