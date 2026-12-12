import { Component, inject } from "@angular/core";
import { ActivatedRoute } from "@angular/router";

@Component({
  selector: "app-coming-soon",
  standalone: true,
  templateUrl: "./coming-soon.component.html",
  host: { class: "u-block" },
})
export class ComingSoonComponent {
  private readonly route = inject(ActivatedRoute);
  readonly featureTitle = this.route.snapshot.data["featureTitle"] as string;
}
