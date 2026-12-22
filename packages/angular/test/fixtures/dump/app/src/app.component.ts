import { Component } from "@angular/core";

import { title } from "@fixture/shared";

@Component({
    selector: "fixture-app",
    template: `<h1>{{ title }}</h1>`,
    styles: `h1 { margin: 0; }`,
})
export class AppComponent {
    readonly title = title;
}
