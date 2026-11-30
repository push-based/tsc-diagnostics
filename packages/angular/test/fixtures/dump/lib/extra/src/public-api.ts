// The secondary entry point imports the primary one by its package name.
import { greet } from "@fixture/dump-lib";

export function shout(name: string): string {
    return greet(name).toUpperCase();
}
