/**
 * Generate the Prisma client into a stable directory under apps/api/generated.
 * Does not use a disposable temp directory and does not replace a locked
 * query-engine DLL already loaded from node_modules/.prisma/client.
 *
 * The engine binary stays in apps/api/generated/prisma-client. JavaScript and
 * type declarations are copied into node_modules/.prisma/client so existing
 * @prisma/client imports keep working. Re-run this script after a schema
 * change, and keep the generated directory until the next successful run.
 */
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const apiRoot = resolve(here, "..");
const repoRoot = resolve(apiRoot, "../..");
const schemaPath = resolve(apiRoot, "prisma/schema.prisma");
const generatedRoot = resolve(apiRoot, "generated");
const outputDir = resolve(generatedRoot, "prisma-client");
const schemaCopy = resolve(generatedRoot, "prisma-schema.prisma");
const outputPosix = outputDir.replace(/\\/g, "/");

mkdirSync(generatedRoot, { recursive: true });
rmSync(outputDir, { recursive: true, force: true });

const source = readFileSync(schemaPath, "utf8").replace(/^\uFEFF/, "");
const rewritten = source.replace(
  /generator client \{[^}]*\}/,
  `generator client {\n  provider = "prisma-client-js"\n  output   = "${outputPosix}"\n}`
);
if (rewritten === source) {
  console.error("generator client block was not found");
  process.exit(1);
}
writeFileSync(schemaCopy, rewritten, "utf8");

const prismaCli = [
  resolve(repoRoot, "node_modules/prisma/build/index.js"),
  resolve(apiRoot, "node_modules/prisma/build/index.js")
].find((candidate) => {
  try {
    readFileSync(candidate);
    return true;
  } catch {
    return false;
  }
});
if (!prismaCli) {
  console.error("prisma CLI was not found");
  process.exit(1);
}

const child = spawn(process.execPath, [prismaCli, "generate", "--schema", schemaCopy], {
  cwd: apiRoot,
  stdio: "inherit"
});
const code = await new Promise((done) => child.on("close", done));
if (code !== 0) process.exit(code ?? 1);

const destination = resolve(repoRoot, "node_modules/.prisma/client");
const copy = spawn(
  "robocopy",
  [outputDir, destination, "/E", "/XF", "query_engine-windows.dll.node", "/NFL", "/NDL", "/NJH", "/NJS", "/NP"],
  { stdio: "inherit" }
);
const copyCode = await new Promise((done) => copy.on("close", done));
if (copyCode >= 8) process.exit(copyCode);
console.log(`PRISMA_GENERATE_OK output=${outputPosix}`);
