// Invalid: implements Mode A and Mode B.
module.exports = {
    name: "both-modes",
    supportsBuild: true,
    supportsTrace: true,
    resolveCli: () => "tsc.js",
    run: async () => ({ command: [], exitCode: 0, signal: null, stdout: "", stderr: "" }),
};
