import assert from "node:assert/strict";
import { readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const baseUrl = process.env.SOCIAL_TEST_URL ?? process.argv[2] ?? "http://localhost:3000";
const dataFile = path.join(process.cwd(), "data", "social-links.json");
const localEnv = await readFile(new URL("../.env.local", import.meta.url), "utf8").catch(() => "");
const localToken = localEnv
  .split(/\r?\n/)
  .find((line) => /^\s*UPLOAD_ADMIN_TOKEN\s*=/.test(line))
  ?.replace(/^\s*UPLOAD_ADMIN_TOKEN\s*=\s*/, "")
  .trim()
  .replace(/^(?:"(.*)"|'(.*)')$/, (_match, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
const token = process.env.ADMIN_TEST_TOKEN ?? localToken;
if (!token || token.length < 32) throw new Error("Set ADMIN_TEST_TOKEN or UPLOAD_ADMIN_TOKEN in .env.local before running this test.");

const origin = new URL(baseUrl).origin;
let sessionCookie = null;
let originalFile = null;
let fileExisted = false;
let snapshotReady = false;

async function send(pathname, options = {}, withSession = true) {
  const headers = new Headers(options.headers ?? {});
  if (["POST", "PUT", "PATCH", "DELETE"].includes((options.method ?? "GET").toUpperCase()) && !headers.has("origin")) {
    headers.set("Origin", origin);
  }
  if (withSession && sessionCookie) headers.set("Cookie", sessionCookie);
  return fetch(new URL(pathname, baseUrl), { ...options, headers, redirect: "manual" });
}

async function json(response) {
  return response.json();
}

async function restoreData() {
  if (fileExisted && originalFile) {
    await writeFile(dataFile, originalFile);
  } else {
    await unlink(dataFile).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

try {
  originalFile = await readFile(dataFile).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  fileExisted = originalFile !== null;
  snapshotReady = true;

  const deniedSave = await send("/api/social-links", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ links: [] }),
  }, false);
  assert.equal(deniedSave.status, 401, "social settings must require an admin session");

  const loginForm = new FormData();
  loginForm.set("key", token);
  const login = await send("/api/admin/session", { method: "POST", body: loginForm }, false);
  assert.equal(login.status, 303, "admin login must succeed with configured key");
  sessionCookie = login.headers.get("set-cookie")?.split(";", 1)[0] ?? null;
  assert.ok(sessionCookie, "admin login must set a session cookie");

  const initialAdmin = await send("/api/social-links");
  assert.equal(initialAdmin.status, 200);
  const originalLinks = (await json(initialAdmin)).links ?? [];
  assert.deepEqual(originalLinks.map((link) => link.id).sort(), ["instagram", "telegram", "tiktok", "twitch", "whatsapp"]);

  const foreignOrigin = await send("/api/social-links", {
    method: "PUT",
    headers: { Origin: "https://attacker.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ links: originalLinks }),
  });
  assert.equal(foreignOrigin.status, 403, "cross-origin settings changes must be rejected");

  const invalidUrlLinks = originalLinks.map((link) => link.id === "tiktok"
    ? { ...link, username: "bad", url: "https://tiktok.com.evil.example/@bad", enabled: true }
    : link);
  const invalidUrl = await send("/api/social-links", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ links: invalidUrlLinks }),
  });
  assert.equal(invalidUrl.status, 400, "untrusted social domains must be rejected");

  const testLinks = originalLinks.map((link) => link.id === "tiktok"
    ? { ...link, username: "@integration-test", url: "https://www.tiktok.com/@integration-test", enabled: true, order: 1 }
    : { ...link, enabled: false });
  const saved = await send("/api/social-links", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ links: testLinks }),
  });
  assert.equal(saved.status, 200, "authorized settings changes should save");
  assert.equal((await json(saved)).links?.find((link) => link.id === "tiktok")?.enabled, true);

  const publicLinksResponse = await send("/api/social-links", {}, false);
  assert.equal(publicLinksResponse.status, 200);
  const publicLinks = (await json(publicLinksResponse)).links ?? [];
  assert.equal(publicLinks.length, 1, "public API must hide disabled networks");
  assert.equal(publicLinks[0].url, "https://www.tiktok.com/@integration-test");

  const restored = await send("/api/social-links", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ links: originalLinks }),
  });
  assert.equal(restored.status, 200, "test must restore previous social settings");
  await restoreData();
  sessionCookie = null;
  console.log("Social links checks passed: admin authorization, same-origin protection, URL validation, public filtering, server persistence, and restoration of existing settings.");
} finally {
  if (sessionCookie) {
    try {
      await send("/api/social-links", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ links: JSON.parse(originalFile?.toString("utf8") ?? "[]") }),
      });
    } catch {
      // The settings snapshot is restored directly below if the API is unavailable.
    }
    await send("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
  }
  if (snapshotReady) await restoreData();
}
