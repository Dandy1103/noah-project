import { Component, signal } from "@angular/core";
import { RouterOutlet } from "@angular/router";
import { createSessionCheck } from "@dandy1103/common";
@Component({
  selector: "app-root",
  standalone: true,
  imports: [RouterOutlet],
  templateUrl: "./app.component.html",
})
export class AppComponent {
  readonly shellReady = signal(false);
  private readonly signedIn = createSessionCheck({
    redirectOnNetworkError: true,
  });

  constructor() {
    void this.open();
  }

  private async open(): Promise<void> {
    if (!(await this.signedIn())) return;
    this.shellReady.set(true);
  }
}
