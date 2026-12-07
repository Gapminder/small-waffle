import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";

process.env.EVENTFILENAME = "test";
process.env.VERBOSITY = "0";
const { default: Koa } = await import("koa");
const { default: Router } = await import("koa-router");
const { default: jwt } = await import("koa-jwt");
const { default: Urlon } = await import("urlon");
const { default: request } = await import("supertest");
const { default: cron } = await import("node-cron");
const { loadEventsFromFile } = await import("../../src/event-analytics.js");
const { datasetControlList } = await import("../../src/datasetControl.js");
const { accessControlListLookup, permalinkAccessControlListLookup } = await import("../../src/accessControl.js");
const { datasetBranchCommitMapping, datasetVersionReaderInstances } = await import("../../src/datasetManagement.js");
const { default: initRoutes } = await import("../../src/api.js");
await loadEventsFromFile();
for (const task of cron.getTasks().values()) task.destroy();

test("private queries, redirects and assets require valid access and are never publicly cached", async () => {
  const dir = mkdtempSync(join(tmpdir(), "waffle-private-"));
  const cwd = process.cwd();
  const mode = process.env.WAFFLE_PUBLIC_ONLY;
  const secret = "fixture-secret-only";
  const sign = sub => {
    const payload = [Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
      Buffer.from(JSON.stringify({ sub, exp: Math.floor(Date.now()/1000)+60 })).toString("base64url")].join(".");
    return payload + "." + createHmac("sha256", secret).update(payload).digest("base64url");
  };
  try {
    process.env.WAFFLE_PUBLIC_ONLY = "0";
    process.chdir(dir);
    for (const [slug, is_private] of [["private", true], ["public", false]]) {
      datasetControlList.push({ slug, githubRepoId: "fixture/" + slug, branches: ["main"], is_private });
      datasetBranchCommitMapping[slug] = { main: "abcdef123456" };
      datasetVersionReaderInstances[slug] = { main: { read: async () => ({ header: ["concept"], rows: [["name"]] }) } };
      const folder = join(dir, "datasets", "fixture", slug, "main");
      mkdirSync(join(folder, "assets"), { recursive: true });
      mkdirSync(join(folder, ".git"), { recursive: true });
      writeFileSync(join(folder, "assets/data.json"), '{"asset":true}');
      writeFileSync(join(folder, "secret.csv"), "secret");
      writeFileSync(join(folder, ".git/config"), "secret");
    }
    const privateFolder = join(dir, "datasets/fixture/private/main");
    symlinkSync(join(privateFolder, "secret.csv"), join(dir, "datasets/fixture/public/main/assets/leak.txt"));
    accessControlListLookup.set("reader.dataset.private", "reader");
    permalinkAccessControlListLookup.set("share-fixture.dataset.private", "reader");

    const app = new Koa();
    app.on("error", () => {});
    const { noCacheErrors } = await import("../../src/serveDatasetAsset.js");
    app.use(noCacheErrors);
    app.use(jwt({ secret, algorithms: ["HS256"], passthrough: true }));

    const router = new Router();
    initRoutes(router);
    app.use(router.routes());
    const client = request(app.callback());
    const v3Query = Urlon.stringify({ select: { key: ["concept"], value: ["concept_type", "name"] }, from: "concepts" });
    for (const version of ["v2", "v3"]) {
      const query = version === "v2" ? "_language=en&select_key@=concept;&value@=concept/_type&=name;;&from=concepts" : v3Query;
      const url = `/${version}/private/main/abcdef1?${query}`;
      for (const token of [null, sign("outsider"), sign("reader") + "invalid"]) {
        const req = client.get(url);
        if (token) req.set("Authorization", "Bearer " + token);
        const response = await req;
        assert.equal(response.status, 401);
        assert.match(response.headers["cache-control"], /no-store/);
      }
      const allowed = await client.get(url).set("Authorization", "Bearer " + sign("reader"));
      assert.equal(allowed.status, 200, allowed.text);
      assert.match(allowed.headers["cache-control"], /private, no-store/);
      const redirect = await client.get(`/${version}/private?${query}`).set("x-share-token", "share-fixture");
      assert.equal(redirect.status, 302);
      assert.match(redirect.headers["cache-control"], /private, no-store/);
      const asset = await client.get(`/${version}/private/main/abcdef1/assets/data.json`)
        .set("Authorization", "Bearer " + sign("reader"));
      assert.equal(asset.status, 302);
      assert.match(asset.headers["cache-control"], /private, no-store/);
    }
    const raw = "/fixture/private/main/assets/data.json";
    assert.equal((await client.get(raw)).status, 401);
    const asset = await client.get(raw).set("Authorization", "Bearer " + sign("reader"));
    assert.equal(asset.status, 200);
    assert.match(asset.headers["cache-control"], /private, no-store/);
    assert.equal((await client.get(raw).set("x-share-token", "share-fixture")).status, 200);
    for (const file of ["/fixture/private/main/secret.csv", "/fixture/private/main/.git/config",
      "/fixture/public/main/assets/leak.txt", "/fixture/private/main/assets/%2e%2e%2fsecret.csv"]) {
      assert.equal((await client.get(file).set("Authorization", "Bearer " + sign("reader"))).status, 404, file);
    }
    const publicAsset = await client.get("/fixture/public/main/assets/data.json");
    assert.equal(publicAsset.status, 200);
    assert.match(publicAsset.headers["cache-control"], /^public/);
    const publicQuery = await client.get("/v3/public/main/abcdef1?" + v3Query);
    assert.equal(publicQuery.status, 200);
    assert.match(publicQuery.headers["cache-control"], /^public/);
    accessControlListLookup.delete("reader.dataset.private");
    const revoked = await client.get("/v3/private/main/abcdef1?" + v3Query)
      .set("Authorization", "Bearer " + sign("reader"));
    assert.equal(revoked.status, 401);
    assert.match(revoked.headers["cache-control"], /no-store/);
    process.env.WAFFLE_PUBLIC_ONLY = "1";
    assert.equal((await client.get(raw).set("Authorization", "Bearer " + sign("reader"))).status, 401);

  } finally {
    process.chdir(cwd);
    if (mode === undefined) delete process.env.WAFFLE_PUBLIC_ONLY; else process.env.WAFFLE_PUBLIC_ONLY = mode;
    datasetControlList.splice(0);
    accessControlListLookup.clear();
    permalinkAccessControlListLookup.clear();
    for (const slug of ["private", "public"]) {
      delete datasetBranchCommitMapping[slug];
      delete datasetVersionReaderInstances[slug];
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
