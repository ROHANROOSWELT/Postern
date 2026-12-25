#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const version = rootPkg.version ?? "0.1.0";

const distSdkDir = path.join(rootDir, "dist-sdk");
const releaseDir = path.join(rootDir, "release-artifacts");
const stagingDir = path.join(releaseDir, "postern-sdk");

console.log(`[pack-sdk] Building @postern/sdk v${version} with tsconfig.sdk.json...`);
fs.rmSync(distSdkDir, { recursive: true, force: true });
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(stagingDir, { recursive: true });

execFileSync("npx", ["tsc", "-p", "tsconfig.sdk.json"], {
  cwd: rootDir,
  stdio: "inherit",
});

fs.cpSync(distSdkDir, path.join(stagingDir, "dist"), { recursive: true });
fs.copyFileSync(
  path.join(rootDir, "packages/sdk/README.md"),
  path.join(stagingDir, "README.md"),
);

const licensePath = path.join(rootDir, "LICENSE");
if (fs.existsSync(licensePath)) {
  fs.copyFileSync(licensePath, path.join(stagingDir, "LICENSE"));
}

const sdkPkg = {
  name: "@postern/sdk",
  version,
  description:
    "TypeScript/JavaScript SDK for Postern — immutable, adminless, pre-signed lending exits on Stellar Soroban.",
  type: "module",
  license: "MIT",
  repository: {
    type: "git",
    url: "https://github.com/ROHANROOSWELT/Postern.git",
  },
  homepage: "https://postern-phi.vercel.app",
  bugs: {
    url: "https://github.com/ROHANROOSWELT/Postern/issues",
  },
  keywords: [
    "stellar",
    "soroban",
    "defi",
    "blend",
    "sep-56",
    "cap-85",
    "pre-signed",
    "relayer",
    "sdk",
    "postern",
  ],
  main: "./dist/index.js",
  types: "./dist/index.d.ts",
  exports: {
    ".": {
      types: "./dist/index.d.ts",
      import: "./dist/index.js",
    },
    "./adapters": {
      types: "./dist/adapters/index.d.ts",
      import: "./dist/adapters/index.js",
    },
    "./watcher": {
      types: "./dist/watcher/index.d.ts",
      import: "./dist/watcher/index.js",
    },
  },
  files: ["dist", "README.md", ...(fs.existsSync(licensePath) ? ["LICENSE"] : [])],
  peerDependencies: {
    "@stellar/stellar-sdk": ">=17.4.0",
  },
  engines: {
    node: ">=22.12.0",
  },
};

fs.writeFileSync(
  path.join(stagingDir, "package.json"),
  `${JSON.stringify(sdkPkg, null, 2)}\n`,
  "utf8",
);

console.log("[pack-sdk] Packing npm tarball...");
const packedName = execFileSync("npm", ["pack", "--pack-destination", releaseDir], {
  cwd: stagingDir,
  encoding: "utf8",
})
  .trim()
  .split(/\r?\n/u)
  .pop();

if (!packedName) {
  throw new Error("npm pack did not emit a tarball filename.");
}

const rawTgzPath = path.join(releaseDir, packedName);
const tgzName = `postern-sdk-${version}.tgz`;
const tgzPath = path.join(releaseDir, tgzName);
if (rawTgzPath !== tgzPath) {
  fs.renameSync(rawTgzPath, tgzPath);
}

const zipName = `postern-sdk-${version}.zip`;
const zipPath = path.join(releaseDir, zipName);
console.log("[pack-sdk] Creating zip archive...");
execFileSync(
  "python3",
  [
    "-c",
    `
import os, zipfile, sys
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zf:
    for root, _, files in os.walk(src):
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.join("postern-sdk", os.path.relpath(full, src))
            zf.write(full, rel)
`,
    stagingDir,
    zipPath,
  ],
  { stdio: "inherit" },
);

function sha256(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

const sums = [
  `${sha256(tgzPath)}  ${tgzName}`,
  `${sha256(zipPath)}  ${zipName}`,
].join("\n") + "\n";

fs.writeFileSync(path.join(releaseDir, "SHA256SUMS.txt"), sums, "utf8");
fs.rmSync(stagingDir, { recursive: true, force: true });

console.log(`[pack-sdk] Ready in ${releaseDir}:`);
console.log(`  - ${tgzName} (${(fs.statSync(tgzPath).size / 1024).toFixed(1)} KB)`);
console.log(`  - ${zipName} (${(fs.statSync(zipPath).size / 1024).toFixed(1)} KB)`);
console.log("  - SHA256SUMS.txt");
