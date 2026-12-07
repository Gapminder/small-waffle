import assert from "node:assert/strict";
import test from "node:test";
import * as api from "../../.github/scripts/publish-image.mjs";

const app = "small-waffle";
  test(app + ": version tags must match the committed package version", () => {
    assert.equal(api.releaseVersion("4.0.1", "v4.0.1"), "4.0.1");
    assert.equal(api.releaseVersion("4.0.1-rc.1"), "4.0.1-rc.1");
    assert.throws(() => api.releaseVersion("4.0.1", "v4.0.0"));
    for (const version of ["latest", "../bad", "4.0.1+local", undefined]) {
      assert.throws(() => api.releaseVersion(version));
    }
  });
  test(app + ": only an authenticated manifest 404 permits a new release", async () => {
    for (const status of [200, 404, 401, 403, 429, 500]) {
      const calls = [];
      const options = {
        user: "fixture-user", token: "fixture-only",
        request: async (url, init) => {
          calls.push({ url, init });
          return calls.length === 1
            ? new Response(JSON.stringify({ token: "fixture-bearer" }), { status: 200 })
            : new Response(null, { status });
        },
      };
      if (status === 200 || status === 404) {
        assert.equal(await api.releaseExists("gapminder/example", "1.0.0", options), status === 200);
      } else {
        await assert.rejects(api.releaseExists("gapminder/example", "1.0.0", options), /lookup failed/);
      }
      assert.equal(calls[1].init.method, "HEAD");
      assert.equal(calls[1].init.headers.Authorization, "Bearer fixture-bearer");
      assert.equal(calls[1].url, "https://ghcr.io/v2/gapminder/example/manifests/1.0.0");
    }
  });
  test(app + ": missing credentials and registry authentication failures stop lookup", async () => {
    let calls = 0;
    await assert.rejects(api.releaseExists("gapminder/example", "1.0.0", {}), /required/);
    await assert.rejects(api.releaseExists("gapminder/example", "1.0.0", {
      user: "fixture-user", token: "fixture-only",
      request: async () => { calls++; return new Response(null, { status: 403 }); },
    }), /authentication failed/);
    assert.equal(calls, 1);
  });

test("network failure after a build is retried using fresh registry connections", async () => {
  let authCalls = 0;
  let manifestCalls = 0;
  const waits = [];
  const exists = await api.releaseExists("gapminder/example", "4.0.1", {
    user: "fixture-user", token: "fixture-only",
    pause: async ms => { waits.push(ms); },
    request: async (url, options) => {
      assert.equal(options.headers.Connection, "close");
      if (new URL(url).pathname === "/token") {
        authCalls++;
        return new Response('{"token":"fixture-bearer"}');
      }
      manifestCalls++;
      if (manifestCalls === 1) throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      return new Response(null, { status: 404 });
    },
  });
  assert.equal(exists, false);
  assert.equal(authCalls, 1);
  assert.equal(manifestCalls, 2);
  assert.deepEqual(waits, [1000]);
});

test("persistent registry network failures stop publishing with a useful, sanitized error", async () => {
  let calls = 0;
  await assert.rejects(api.releaseExists("gapminder/example", "4.0.1", {
    user: "fixture-user", token: "do-not-print",
    pause: async () => {},
    request: async () => {
      calls++;
      throw new TypeError("fetch failed do-not-print", { cause: { code: "ECONNRESET" } });
    },
  }), error => {
    assert.match(error.message, /GHCR GET \/token failed after 3 attempts \(ECONNRESET\)/);
    assert(!error.message.includes("do-not-print"));
    return true;
  });
  assert.equal(calls, 3);
});
