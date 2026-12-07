import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { datasetControlList } from "./datasetControl.js";
import { checkDatasetAccess } from "./accessControl.js";

// Only configured asset directories are downloadable; never raw CSVs or .git.
export async function serveDatasetAsset(ctx) {
  ctx.set("Cache-Control", "private, no-store, max-age=0");
  let requestPath;
  try { requestPath = decodeURIComponent(ctx.path); }
  catch { ctx.throw(400, "Invalid asset path"); }
  if (requestPath.split("/").some(part => part === "." || part === ".." || part.startsWith(".")) || requestPath.includes("\\") || requestPath.includes("\0")) {
    ctx.throw(404, "Asset not found");
  }
  const matches = datasetControlList.flatMap(dataset => dataset.branches.map(branch => ({
    dataset, prefix: `/${dataset.githubRepoId}/${branch}/assets/`,
  }))).filter(({ prefix }) => requestPath.startsWith(prefix));
  if (!matches.length) ctx.throw(404, "Asset not found");
  const user = { sub: ctx.state.user?.sub, permalinkToken: ctx.get("x-share-token") };
  if (matches.some(({ dataset }) => dataset.is_private !== false && (
    process.env.WAFFLE_PUBLIC_ONLY === "1" || !checkDatasetAccess(user, dataset.slug, "reader")
  ))) ctx.throw(401, "Dataset access denied");

  const root = path.resolve("datasets");
  let file;
  try {
    file = await realpath(path.join(root, requestPath));
    const datasetRoot = await realpath(root);
    const assetRoot = await realpath(path.join(root, matches[0].prefix));
    if (assetRoot !== path.resolve(datasetRoot, "." + matches[0].prefix) || !file.startsWith(assetRoot + path.sep) || !(await stat(file)).isFile()) {
      ctx.throw(404, "Asset not found");
    }
  } catch (error) {
    if (error.status) throw error;
    ctx.throw(404, "Asset not found");
  }
  if (matches.every(({ dataset }) => dataset.is_private === false)) {
    ctx.set("Cache-Control", "public, s-maxage=31536000, max-age=14400");
  }
  ctx.type = path.extname(file);
  ctx.body = createReadStream(file);
}

// Koa clears response headers when handling a thrown error, including JWT errors.
export async function noCacheErrors(ctx, next) {
  try { await next(); }
  catch (error) {
    error.headers = { ...error.headers, "Cache-Control": "private, no-store, max-age=0" };
    throw error;
  }
}
