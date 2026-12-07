import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.EVENTFILENAME = "test";
process.env.VERBOSITY = "0";
const { checkGithubAppConnection } = await import("../../src/githubAppConnection.js");
const { default: cron } = await import("node-cron");
const { loadEventsFromFile } = await import("../../src/event-analytics.js");
const { datasetControlList } = await import("../../src/datasetControl.js");
const { accessControlListLookup } = await import("../../src/accessControl.js");
const { default: redirectLogic } = await import("../../src/api-redirect-logic.js");
await loadEventsFromFile();
for (const task of cron.getTasks().values()) task.destroy();

test("Fetcher connection errors are descriptive; /info reveals them only after access checks", async () => {
  const keys = ["SERVER_ID", "WAFFLE_FETCHER_APP_ID", "WAFFLE_FETCHER_APP_INSTALLATION_ID",
    "WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH", "WAFFLE_FETCHER_APP_TOKEN", "WAFFLE_FETCHER_APP_TOKEN_EXPIRESAT"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const dir = mkdtempSync(join(tmpdir(), "waffle-fetcher-"));
  const file = join(dir, "key.pem");
  const user = { sub: "fixture-owner" };
  const slug = "fixture-private";
  try {
    for (const key of keys) delete process.env[key];
    let called = false;
    const missing = await checkGithubAppConnection("123", async () => { called = true; });
    assert.match(missing, /WAFFLE_FETCHER_APP_ID/);
    assert.match(missing, /WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH/);
    assert.equal(called, false);

    process.env.SERVER_ID = "fixture-server";
    datasetControlList.push({ slug, branches: ["main"], is_private: true, waffleFetcherAppInstallationId: "123" });
    accessControlListLookup.set(user.sub + ".server.fixture-server", "owner");
    const request = who => redirectLogic({
      params: { datasetSlug: slug, branch: "main" }, type: "info", user: who,
      callback: () => { throw new Error("Dataset is not loaded"); },
    });
    assert.equal((await request({})).status, 401);
    const unavailable = await request(user);
    assert.equal(unavailable.status, 503);
    assert.match(unavailable.error, /PRIVATE_KEY_PATH/);
    assert.match(unavailable.cacheControl, /no-store/);

    process.env.WAFFLE_FETCHER_APP_ID = "1";
    process.env.WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH = file;
    assert.match(await checkGithubAppConnection("123"), /missing or unreadable/);
    writeFileSync(file, "fixture-not-a-real-key");
    const failed = await checkGithubAppConnection("123", async () => { throw new Error("secret-upstream-request"); });
    assert.match(failed, /could not authenticate/);
    assert(!failed.includes("secret"));
    assert.equal(await checkGithubAppConnection("123", async installation => {
      assert.equal(installation, "123");
      return "fixture-token";
    }), null);

    // Reuse the existing token-cache path to test the route without GitHub calls.
    process.env.WAFFLE_FETCHER_APP_TOKEN = "fixture-token";
    process.env.WAFFLE_FETCHER_APP_TOKEN_EXPIRESAT = "2099-01-01T00:00:00Z";
    assert.equal((await request(user)).status, 404);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
    datasetControlList.splice(datasetControlList.findIndex(dataset => dataset.slug === slug), 1);
    accessControlListLookup.clear();
    rmSync(dir, { recursive: true, force: true });
  }
});
