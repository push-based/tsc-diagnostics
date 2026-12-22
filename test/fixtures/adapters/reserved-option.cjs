// Invalid: declares an option core already has.
module.exports = {
    name: "reserved-option",
    supportsBuild: true,
    supportsTrace: true,
    options: [{ name: "trace", type: "boolean", description: "Clashes with --trace." }],
    run: async () => ({ command: [], exitCode: 0, signal: null, stdout: "", stderr: "" }),
};
