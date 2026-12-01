import { Component } from "@angular/core";

// `([hidden])` has the parentheses and brackets of a two-way binding the wrong
// way round. Angular's extended template check "invalidBananaInBox" (NG8101)
// reports that as a warning by default; angularCompilerOptions.extendedDiagnostics
// can suppress it or make it an error.
@Component({
  selector: "fixture-extended-check",
  standalone: true,
  template: `<div ([hidden])="hidden"></div>`,
})
export class ExtendedCheckComponent {
  hidden = false;
}
