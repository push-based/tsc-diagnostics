import { Component, Input } from "@angular/core";

@Component({
  selector: "fixture-hello",
  standalone: true,
  template: `<p>Hello {{ name.toUpperCase() }}</p>`,
})
export class HelloComponent {
  @Input() name = "world";
}
