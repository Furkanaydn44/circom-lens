import { workflowCommand } from "./github.js";
import { run } from "./run.js";

try {
  const result = await run(process.env);
  if (result.failed) process.exitCode = 1;
} catch (err) {
  console.log(workflowCommand("error", `circom-lens: ${(err as Error).message}`));
  process.exitCode = 1;
}
