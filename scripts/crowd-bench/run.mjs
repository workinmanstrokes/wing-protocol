/**
 * Big-fight sim cost, measured headless in Node:
 *   node scripts/crowd-bench/run.mjs
 * Prints the median ms per 60 Hz sim step for crowds of 40-320 enemies with a homing mech
 * (Serpent) and a straight-shot mech (Aether), plus the spawner count check.
 */
import { build } from "vite";
import { pathToFileURL } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

const here = dirname(new URL(import.meta.url).pathname);
const out = join(mkdtempSync(join(tmpdir(), "wp-bench-")), "bench.mjs");
await build({
  configFile: false,
  logLevel: "error",
  mode: "development",
  build: {
    ssr: join(here, "entry.ts"),
    outDir: dirname(out),
    emptyOutDir: false,
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "bench.mjs" } },
  },
  ssr: { noExternal: true },
});
const b = await import(pathToFileURL(out).href);
// throwaway pass so the JIT has compiled the hot paths before anything is timed
b.crowd("serpent", 240);
b.crowd("aether", 240);
const results = [];
for (const mech of ["serpent", "aether"]) {
  for (const n of [40, 120, 240, 320]) results.push({ mech, ...b.crowd(mech, n) });
}
const drift = b.spawnerDrift("aether", 180);
console.log(JSON.stringify({ results, drift }, null, 1));
