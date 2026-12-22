import { Component, Input } from "@angular/core";

// The template calls a method `string` does not have: with strictTemplates
// this is a template type-check error, so the compile fails.
@Component({
  selector: "fixture-template-error",
  standalone: true,
  template: `<p>{{ name.toFixed(2) }}</p>`,
})
export class TemplateErrorComponent {
  @Input() name = "world";
}
