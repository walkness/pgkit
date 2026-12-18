import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import semver from "semver";
import { testPackages } from "./test-packages.mjs";

const version = process.env.PGKIT_VERSION ?? "0.0.0-dev.0";
if (semver.valid(version) !== version) {
  throw new Error("Expected a package version such as 0.1.0 or 0.1.0-rc.1");
}

const output = resolve("dist", version);
await mkdir(output, { recursive: true });

const packages = ["core", "auth", "nextjs", "apollo"];

const root = await mkdtemp(`${output}/stage-`);
try {
  execFileSync(
    process.execPath,
    ["node_modules/typescript-native/bin/tsc", "-p", "tsconfig.packages.json", "--outDir", root],
    { stdio: "inherit" },
  );
  for (const id of packages) await pack(id);
} finally {
  await rm(root, { recursive: true, force: true });
}

if (process.argv.includes("--test")) await testPackages({ output, packages, version });

async function pack(id) {
  const directory = `packages/${id}`;
  const manifest = JSON.parse(await readFile(`${directory}/package.json`, "utf8"));
  if (manifest.name !== `@pgkit/${id}`) throw new Error(`Unexpected package in ${directory}`);

  manifest.version = version;
  manifest.repository = {
    type: "git",
    url: "git+https://github.com/walkness/pgkit.git",
    directory,
  };
  if (manifest.dependencies?.["@pgkit/core"]) {
    throw new Error(`${manifest.name} must declare @pgkit/core as a peer dependency`);
  }
  // Packages that use Core require the Core from the same release.
  if (manifest.peerDependencies?.["@pgkit/core"]) {
    manifest.peerDependencies["@pgkit/core"] = version;
  }
  const stage = `${root}/${id}`;
  await rename(`${stage}/src`, `${stage}/dist`);
  for (const file of ["LICENSE", "README.md", ...manifest.files]) {
    if (file !== "dist") {
      await cp(`${directory}/${file}`, `${stage}/${file}`, { recursive: true });
    }
  }
  await writeFile(`${stage}/package.json`, JSON.stringify(manifest, null, 2) + "\n");
  execFileSync("npm", ["pack", "--loglevel=warn", stage, "--pack-destination", output], {
    stdio: "inherit",
  });
}
