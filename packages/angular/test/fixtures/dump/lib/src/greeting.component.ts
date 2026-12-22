import { Component, input } from "@angular/core";

import { greet } from "./greet";

@Component({
    selector: "fixture-greeting",
    template: `<p class="greeting">{{ text() }}</p>`,
    styleUrl: "./greeting.component.css",
})
export class GreetingComponent {
    readonly name = input("world");

    text(): string {
        return greet(this.name());
    }
}
