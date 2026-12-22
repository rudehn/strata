// The harness itself: what it starts must not outlive it.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const HARNESS = fileURLToPath(new URL("harness.ts", import.meta.url));

test("the server stops when the run that started it is killed", async () => {
  test.setTimeout(180_000);
  // Stands in for a test worker, which may be killed with no chance to clean up.
  const script = `const { startStack } = await import(${JSON.stringify(HARNESS)}); console.log((await startStack()).url);`;
  const worker = spawn(process.execPath, ["--input-type=module", "--eval", script], { stdio: ["ignore", "pipe", "inherit"] });
  const [url] = (await once(createInterface({ input: worker.stdout }), "line")) as [string];
  expect((await fetch(url)).ok).toBe(true);

  worker.kill("SIGKILL");

  const answers = () => fetch(url).then(
    () => true,
    () => false,
  );
  await expect.poll(answers).toBe(false);
});
