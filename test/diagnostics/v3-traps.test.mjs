import test from "node:test";
import assert from "node:assert/strict";

// The traps that caught new agents on /v3 (hq experiment 2026-10-09-ddf-agent-access):
// an unpinned URL answered 302 with only "Redirecting to ...", and the /v3 parse error
// named "URLON v2.1.0", the syntax /v3 rejects.
process.env.EVENTFILENAME = "test";
process.env.VERBOSITY = "0";
const { default: Koa } = await import("koa");
const { default: Router } = await import("koa-router");
const { default: Urlon } = await import("urlon");
const { default: request } = await import("supertest");
const { default: cron } = await import("node-cron");
const { loadEventsFromFile } = await import("../../src/event-analytics.js");
const { datasetControlList } = await import("../../src/datasetControl.js");
const { datasetBranchCommitMapping, datasetVersionReaderInstances } = await import("../../src/datasetManagement.js");
const { default: initRoutes } = await import("../../src/api.js");
const { V3_QUERY_EXAMPLE, V2_QUERY_EXAMPLE } = await import("../../src/api-errors.js");
await loadEventsFromFile();
for (const task of cron.getTasks().values()) task.destroy();

test("/v3 explains its URLON 3 syntax and its pinning redirect; /v2 keeps the old syntax", async () => {
  const slug = "fixture-public";
  datasetControlList.push({ slug, githubRepoId: "fixture/" + slug, branches: ["main"], is_private: false });
  datasetBranchCommitMapping[slug] = { main: "abcdef123456" };
  datasetVersionReaderInstances[slug] = { main: { read: async () => ({ header: ["concept"], rows: [["name"]] }) } };
  try {
    const app = new Koa();
    app.on("error", () => {});
    const router = new Router();
    initRoutes(router);
    app.use(router.routes());
    const client = request(app.callback());

    // The documented examples parse with the library each route uses.
    assert.equal(Urlon.parse(V3_QUERY_EXAMPLE).from, "concepts");
    assert.throws(() => Urlon.parse(V2_QUERY_EXAMPLE), /Unexpected char/);

    // The v3 example works end to end on a pinned URL.
    const ok = await client.get(`/v3/${slug}/main/abcdef1?${V3_QUERY_EXAMPLE}`);
    assert.equal(ok.status, 200, ok.text);

    // An old-syntax query on /v3: the error names URLON 3, shows a working example and the pinning.
    const bad = await client.get(`/v3/${slug}/main/abcdef1?${V2_QUERY_EXAMPLE}`);
    assert.equal(bad.status, 400);
    assert.match(bad.text, /Query failed to parse/);
    assert.match(bad.text, /URLON 3/);
    assert.ok(bad.text.includes(`/v3/${slug}?${V3_QUERY_EXAMPLE}`), bad.text);
    assert.match(bad.text, /curl -L/);
    assert.doesNotMatch(bad.text, /must be a valid URLON v2\.1\.0/);

    // The same on /v2 still points at the old syntax, and on to /v3.
    const v2ok = await client.get(`/v2/${slug}/main/abcdef1?${V2_QUERY_EXAMPLE}`);
    assert.equal(v2ok.status, 200, v2ok.text);
    const badV2 = await client.get(`/v2/${slug}/main/abcdef1?${V3_QUERY_EXAMPLE}`);
    assert.equal(badV2.status, 400);
    assert.match(badV2.text, /URLON 2\.1\.0/);
    assert.match(badV2.text, /use \/v3/);

    // Unpinned /v3 URLs: still a 302 to the pinned URL, now with a body that says why.
    for (const unpinned of [`/v3/${slug}`, `/v3/${slug}/main`, `/v3/${slug}/main/unknown`]) {
      const res = await client.get(`${unpinned}?${V3_QUERY_EXAMPLE}`);
      assert.equal(res.status, 302, unpinned);
      assert.equal(res.headers.location, `/v3/${slug}/main/abcdef1?${V3_QUERY_EXAMPLE}`);
      assert.match(res.headers["content-type"], /text\/plain/);
      assert.ok(res.text.startsWith(`Redirecting to /v3/${slug}/main/abcdef1?`), res.text);
      assert.match(res.text, /\/v3\/DATASET\/BRANCH\/COMMIT/);
      assert.match(res.text, /curl -L/);
    }
  } finally {
    datasetControlList.splice(0);
    delete datasetBranchCommitMapping[slug];
    delete datasetVersionReaderInstances[slug];
  }
});
