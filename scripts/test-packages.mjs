import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";

export async function testPackages({ output, packages, version }) {
  const app = await mkdtemp(`${output}/app-`);
  const options = { cwd: app, stdio: "inherit" };

  try {
    // Reuse the locked third-party versions, without any workspace links.
    const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
    for (const [path, entry] of Object.entries(lock.packages)) {
      if (!path.startsWith("node_modules/") || entry.link) delete lock.packages[path];
    }
    await writeFile(`${app}/package-lock.json`, JSON.stringify(lock));
    await writeFile(`${app}/package.json`, JSON.stringify({ private: true, type: "module" }));
    // Core is an optional peer, so the other packages must install before it
    // without npm fetching @pgkit/core from the registry.
    const install = (ids) => {
      const files = ids.map((id) => `${output}/pgkit-${id}-${version}.tgz`);
      execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", ...files], options);
    };
    install(packages.filter((id) => id !== "core"));
    install(["core"]);
    // npm ls fails if an installed Core does not satisfy a peer range.
    execFileSync("npm", ["ls", "--all", "@pgkit/core"], options);

    const imports = [];
    for (const id of packages) {
      const dir = `${app}/node_modules/@pgkit/${id}`;
      const pkg = JSON.parse(await readFile(`${dir}/package.json`, "utf8"));
      assert.equal(pkg.name, `@pgkit/${id}`);
      assert.equal(pkg.version, version);
      if (id === "auth" || id === "nextjs") {
        assert.equal(pkg.peerDependencies["@pgkit/core"], version);
        assert.equal(pkg.dependencies?.["@pgkit/core"], undefined);
        await assert.rejects(access(`${dir}/node_modules/@pgkit/core`), {
          code: "ENOENT",
        });
      }
      for (const [path, entry] of Object.entries(pkg.exports)) {
        await access(`${dir}/${entry.types}`);
        imports.push(`import "@pgkit/${id}${path.slice(1)}";`);
      }
    }

    await writeFile(
      `${app}/pgkit.config.mjs`,
      `${imports.join("\n")}\nexport default { migrations: { providers: [] } };\n`,
    );
    execFileSync("./node_modules/.bin/pgkit", ["generate"], options);
  } finally {
    await rm(app, { recursive: true, force: true });
  }
}
