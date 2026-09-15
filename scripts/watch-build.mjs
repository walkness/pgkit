import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";

const roots = ["packages", "examples"];
const rootFiles = ["tsconfig.json", "tsconfig.base.json"];
const ignoredDirectories = new Set(["dist", "node_modules"]);
const sourceFilePattern = /(?:^|\/)(?:package\.json|tsconfig[^/]*\.json)$|\.(?:cts|mts|ts|tsx)$/;

async function collectFiles(directory) {
  const files = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;

    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        files.push(...(await collectFiles(path)));
      }
    } else if (entry.isFile() && sourceFilePattern.test(path)) {
      files.push(path);
    }
  }

  return files;
}

async function snapshot() {
  const files = [...rootFiles];

  for (const root of roots) {
    files.push(...(await collectFiles(root)));
  }

  const hash = createHash("sha256");
  for (const file of files.sort()) {
    hash.update(file);
    hash.update(await readFile(file));
  }

  return hash.digest("hex");
}

function build() {
  return new Promise((resolve) => {
    const child = spawn("npm", ["run", "build"], { stdio: "inherit" });
    child.on("exit", (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
      }
      resolve(code ?? 1);
    });
  });
}

let lastBuiltSnapshot;

while (true) {
  const currentSnapshot = await snapshot();

  if (currentSnapshot !== lastBuiltSnapshot) {
    const result = await build();
    lastBuiltSnapshot = currentSnapshot;
    console.log(
      result === 0
        ? "Build complete. Watching for source changes."
        : `Build failed with exit code ${result}. Watching for source changes.`,
    );
  }

  await new Promise((resolve) => setTimeout(resolve, 1_000));
}
