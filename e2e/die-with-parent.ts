// Loaded into the server under test, ahead of it. A test worker that is killed or crashes stops nothing it started,
// but its end of the pipe to this process closes with it.
process.stdin.on("end", () => process.exit()).resume();
