// Loaded into the server under test, ahead of it. A test worker that is killed or crashes stops nothing it started,
// but its end of the pipe to this process closes with it.
// A container loads it into every Node process, and its health check must be left to finish.
if (process.argv[1]?.endsWith("main.ts")) process.stdin.on("end", () => process.exit()).resume();
