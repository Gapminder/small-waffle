// github-auth.js
import { createAppAuth } from '@octokit/auth-app';
import fs from 'fs';
import Log from "./logger.js";

let cached = { token: null, expiresAt: 0, installationId: null };

export async function getInstallationToken(installationId) {
  const appId = process.env.WAFFLE_FETCHER_APP_ID;
  if (!installationId) installationId = process.env.WAFFLE_FETCHER_APP_INSTALLATION_ID;
  const githubAppPrivateKeyPath = process.env.WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH;

  if (!installationId) return null; // not configured → treat as public

  const now = Date.now();
  if (cached.token && cached.installationId === installationId && now < cached.expiresAt - 5 * 60 * 1000){ //5 min before expiration
    Log.info(`🔓 Github token still good for ${Math.round((cached.expiresAt - now)/60/1000)} min`);
    return cached.token;
  }

  if (process.env.WAFFLE_FETCHER_APP_TOKEN && now < new Date(process.env.WAFFLE_FETCHER_APP_TOKEN_EXPIRESAT).getTime() ) {
    Log.info(`🔓 Using recycled github auth token, still good for \x1b[33m${Math.round((new Date(process.env.WAFFLE_FETCHER_APP_TOKEN_EXPIRESAT).getTime() - now)/60/1000)} min \x1b[0m`); 
    return process.env.WAFFLE_FETCHER_APP_TOKEN;
  }

  Log.info(`🔒 Attempting to get a token from Github...`);
  if (!githubAppPrivateKeyPath || !fs.existsSync(githubAppPrivateKeyPath)) {
    Log.error(`🔴 Github App private key not found at path: ${githubAppPrivateKeyPath}. Set WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH to a valid file path and check that the file is present.`);
    return null; // → treat as public
  }
  const privateKey = fs.readFileSync(githubAppPrivateKeyPath, "utf8");
  const auth = createAppAuth({ appId, privateKey });

  const { token, expiresAt } = await auth({ type: 'installation', installationId });
  cached = { token, expiresAt: new Date(expiresAt).getTime(), installationId };
  Log.info(`🔓 Got new token from Github. It will expire in ${Math.round((cached.expiresAt - now)/60/1000)} min`);
  Log.debug(`\x1b[33mDEBUG-ONLY INFO:`, token, expiresAt);
  return token;
}

export function getGithubAuthHandler(installationId) {
  return async () => {
    const token = await getInstallationToken(installationId);
    if (!token) {
      Log.info(`🔒 Token did not succeed`);
      return null;
    }
    return { username: 'x-access-token', password: token };
  };
}

// Used by /info to distinguish server configuration from a missing dataset.
export async function checkGithubAppConnection(installationId, connect = getInstallationToken) {
  installationId ||= process.env.WAFFLE_FETCHER_APP_INSTALLATION_ID;
  const missing = [];
  if (!installationId) missing.push("WAFFLE_FETCHER_APP_INSTALLATION_ID (or the dataset's waffle_fetcher_app_installation_id)");
  if (!process.env.WAFFLE_FETCHER_APP_ID) missing.push("WAFFLE_FETCHER_APP_ID");
  if (!process.env.WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH) missing.push("WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH");
  if (missing.length) return "Waffle Fetcher is not configured. Set " + missing.join(", ") + " on the Waffle server.";
  try {
    const file = process.env.WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH;
    if (!fs.statSync(file).isFile()) throw new Error("Not a file");
    fs.accessSync(file, fs.constants.R_OK);
  } catch {
    return "Waffle Fetcher's private key is missing or unreadable. Mount the PEM file and check WAFFLE_FETCHER_APP_PRIVATE_KEY_PATH.";
  }
  try {
    if (await connect(installationId)) return null;
  } catch {
    // Do not return upstream request details, credentials, or filesystem paths.
  }
  return "Waffle Fetcher could not authenticate with GitHub. Check the App ID, private key, installation ID, and the server's connection to GitHub.";
}
