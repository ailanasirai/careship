import { build } from "esbuild";
import { copyFile } from "node:fs/promises";

await build({
  entryPoints: ["static/planner.jsx"], outdir: "static/dist", bundle: true,
  minify: true, define: { "process.env.NODE_ENV": '"production"' },
});
await copyFile("static/index.html", "static/dist/index.html");
