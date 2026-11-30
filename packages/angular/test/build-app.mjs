// Test helper: builds a project of an angular.json workspace with its
// `build` target, through @angular-devkit/architect (what `ng build` uses),
// without the Angular CLI. Architect and its core package are dependencies
// of @angular/build and are loaded from there.
//
//   node build-app.mjs <workspace root> <project> <output path>
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const [workspaceRoot, project, outputPath] = process.argv.slice(2).map((value, index) =>
    index === 1 ? value : resolve(value),
);
if (!workspaceRoot || !project || !outputPath) {
    console.error("Usage: node build-app.mjs <workspace root> <project> <output path>");
    process.exit(2);
}

const fromWorkspace = createRequire(join(workspaceRoot, "noop.js"));
const fromBuild = createRequire(fromWorkspace.resolve("@angular/build/package.json"));
const { Architect } = fromBuild("@angular-devkit/architect");
const { WorkspaceNodeModulesArchitectHost } = fromBuild("@angular-devkit/architect/node");
const fromArchitect = createRequire(fromBuild.resolve("@angular-devkit/architect/package.json"));
const { logging, schema, workspaces } = fromArchitect("@angular-devkit/core");
const { NodeJsSyncHost } = fromArchitect("@angular-devkit/core/node");

const registry = new schema.CoreSchemaRegistry();
registry.addPostTransform(schema.transforms.addUndefinedDefaults);

const { workspace } = await workspaces.readWorkspace(
    workspaceRoot,
    workspaces.createWorkspaceHost(new NodeJsSyncHost()),
);
const architect = new Architect(new WorkspaceNodeModulesArchitectHost(workspace, workspaceRoot), registry);

const logger = new logging.Logger("build");
logger.subscribe((entry) => {
    (entry.level === "error" || entry.level === "fatal" ? console.error : console.log)(entry.message);
});

const run = await architect.scheduleTarget({ project, target: "build" }, { outputPath }, { logger });
const result = await run.result;
await run.stop();
process.exit(result.success ? 0 : 1);
