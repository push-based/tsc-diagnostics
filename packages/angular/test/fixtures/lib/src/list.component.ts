import { Component, EventEmitter, Input, Output } from "@angular/core";

import { HelloComponent } from "./hello.component";

export interface Item {
  id: number;
  label: string;
  done: boolean;
}

@Component({
  selector: "fixture-list",
  standalone: true,
  imports: [HelloComponent],
  template: `
    <fixture-hello [name]="title" />
    @if (items.length === 0) {
      <p>Nothing to do.</p>
    } @else {
      <ul>
        @for (item of items; track item.id) {
          <li [class.done]="item.done" (click)="toggle.emit(item)">
            {{ item.id }}: {{ item.label.trim() }}
            @if (item.done) {
              <span>done</span>
            }
          </li>
        }
      </ul>
      <p>{{ remaining() }} of {{ items.length }} left</p>
    }
  `,
})
export class ListComponent {
  @Input() title = "Items";
  @Input() items: Item[] = [];
  @Output() toggle = new EventEmitter<Item>();

  remaining(): number {
    return this.items.filter((item) => !item.done).length;
  }
}
