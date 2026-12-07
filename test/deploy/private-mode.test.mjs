import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("launcher rejects invalid modes and private mode without JWT verification", () => {
  const script = fileURLToPath(new URL("../../scripts/run-container.mjs", import.meta.url));
  for (const [mode, message] of [["invalid", /WAFFLE_PUBLIC_ONLY must be 0 or 1/], ["0", /SUPABASE_JWT_SECRET is required/]]) {
    const env = { ...process.env, WAFFLE_PUBLIC_ONLY: mode };
    delete env.SUPABASE_JWT_SECRET;
    const result = spawnSync(process.execPath, [script], { env, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});
