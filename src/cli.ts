#!/usr/bin/env node

import { decodeSystemValue, resolveFreelandValue } from "./index";

function printHelp(): void {
  process.stdout.write(
    [
      "freeland",
      "",
      "Usage:",
      "  freeland <expression>",
      "  freeland --legacy <expression>",
      "  freeland --runtime railway <expression>",
      "  freeland --help",
      "",
      "Flags:",
      "  --legacy         Return the decoded legacy value instead of the typed v2 envelope.",
      "  --runtime <id>   Adapt the resolved value for a target runtime.",
      "  --cwd <path>     Resolve file/path inputs from a specific base directory.",
      "  --pretty         Pretty-print JSON output.",
      ""
    ].join("\n")
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }

  let legacy = false;
  let pretty = false;
  let runtime: string | undefined;
  let cwd: string | undefined;
  const positional: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === "--legacy") {
      legacy = true;
      continue;
    }
    if (token === "--pretty") {
      pretty = true;
      continue;
    }
    if (token === "--runtime") {
      runtime = args[index + 1];
      index += 1;
      continue;
    }
    if (token === "--cwd") {
      cwd = args[index + 1];
      index += 1;
      continue;
    }
    positional.push(token);
  }

  const expression = positional.join(" ").trim();
  if (!expression) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  if (legacy) {
    const value = await decodeSystemValue(expression, { cwd, runtime: runtime as any });
    process.stdout.write(`${typeof value === "string" ? value : JSON.stringify(value, null, pretty ? 2 : 0)}\n`);
    return;
  }

  const resolved = await resolveFreelandValue(expression, { cwd, runtime: runtime as any });
  process.stdout.write(`${JSON.stringify(resolved, null, pretty ? 2 : 0)}\n`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`freeland: ${message}\n`);
  process.exit(1);
});
