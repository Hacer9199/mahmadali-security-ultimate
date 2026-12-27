import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const baseUrl = process.env.R2_UPLOAD_TEST_URL ?? process.argv[2] ?? "http://127.0.0.1:8789";
const localEnv = await readFile(new URL("../.env.local", import.meta.url), "utf8").catch(() => "");
function readLocalSecret(name) {
  const line = localEnv.split(/\r?\n/).find((entry) => new RegExp(`^\\s*${name}\\s*=`).test(entry));
  return line
    ?.replace(new RegExp(`^\\s*${name}\\s*=\\s*`), "")
    .trim()
    .replace(/^(?:"(.*)"|'(.*)')$/, (_match, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
}
const password = process.env.ADMIN_TEST_PASSWORD ?? readLocalSecret("ADMIN_PASSWORD") ?? readLocalSecret("UPLOAD_ADMIN_TOKEN");
if (!password || password.length < 16) {
  throw new Error("Set ADMIN_TEST_PASSWORD or ADMIN_PASSWORD in .env.local before running this test.");
}

const origin = new URL(baseUrl).origin;
let sessionCookie = null;
let uploadId = null;
let uploadSessionId = null;

async function send(route, options = {}, authenticated = true) {
  const headers = new Headers(options.headers ?? {});
  if (["POST", "PUT", "PATCH", "DELETE"].includes((options.method ?? "GET").toUpperCase())) headers.set("Origin", origin);
  if (authenticated && sessionCookie) headers.set("Cookie", sessionCookie);
  return fetch(new URL(route, baseUrl), { ...options, headers, redirect: "manual" });
}

async function readJson(response) {
  return response.json();
}

async function uploadParts(bytes, filename, metadata, replaceId) {
  const start = await send("/api/uploads/multipart", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, size: bytes.byteLength, ...metadata, ...(replaceId ? { replaceId } : {}) }),
  });
  assert.equal(start.status, 201, "R2 multipart upload should start");
  const session = await readJson(start);
  uploadSessionId = session.sessionId;
  if (!replaceId) uploadId = session.id;

  for (let offset = 0, partNumber = 1; offset < bytes.byteLength; offset += session.chunkSize, partNumber += 1) {
    const part = bytes.subarray(offset, Math.min(bytes.byteLength, offset + session.chunkSize));
    const response = await send(`/api/uploads/multipart?${new URLSearchParams({ sessionId: session.sessionId, partNumber: String(partNumber) })}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: part,
    });
    assert.equal(response.status, 200, `R2 part ${partNumber} should be saved`);
    if (partNumber === 1) {
      const retriedPart = await send(`/api/uploads/multipart?${new URLSearchParams({ sessionId: session.sessionId, partNumber: "1" })}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: part,
      });
      assert.equal(retriedPart.status, 200, "retrying a failed-network part must overwrite that part, not duplicate it");
    }
  }

  const completed = await send("/api/uploads/multipart/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: session.sessionId }),
  });
  assert.equal(completed.status, 201, "R2 upload should complete and create metadata");
  uploadSessionId = null;
  return (await readJson(completed)).file;
}

async function run() {
  const denied = await send("/api/uploads", {}, false);
  assert.equal(denied.status, 401, "upload listing must require an admin session");

  const form = new FormData();
  form.set("password", password);
  const login = await send("/api/admin/session", { method: "POST", body: form }, false);
  assert.equal(login.status, 303);
  assert.match(login.headers.get("location") ?? "", /login=success/);
  sessionCookie = login.headers.get("set-cookie")?.split(";", 1)[0] ?? null;
  assert.ok(sessionCookie, "admin login must issue a session cookie");

  const listing = await send("/api/uploads");
  assert.equal(listing.status, 200);
  const initial = await readJson(listing);
  assert.equal(initial.uploadTransport, "r2-multipart", "Cloudflare must use R2 multipart, not the ephemeral filesystem");
  const originalIds = initial.files.map((file) => file.id).sort();

  const invalidStart = await send("/api/uploads/multipart", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: "invalid-fixture.exe", size: 64, title: "Invalid fixture", description: "", category: "Tests" }),
  });
  assert.equal(invalidStart.status, 201);
  const invalidSession = await readJson(invalidStart);
  uploadSessionId = invalidSession.sessionId;
  const invalidPart = await send(`/api/uploads/multipart?${new URLSearchParams({ sessionId: uploadSessionId, partNumber: "1" })}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: Buffer.alloc(64, 0x41),
  });
  assert.equal(invalidPart.status, 400, "invalid EXE signatures must be rejected before R2 finalization");
  const cancelled = await send(`/api/uploads/multipart?${new URLSearchParams({ sessionId: uploadSessionId })}`, { method: "DELETE" });
  assert.equal(cancelled.status, 200);
  uploadSessionId = null;

  const bytes = Buffer.alloc(16 * 1024 * 1024 + 97);
  bytes.write("MZ");
  bytes.write("r2 upload integration fixture", 2);
  const metadata = { title: "R2 upload integration", description: "R2 multipart test file", category: "Tests" };
  let file = await uploadParts(bytes, "r2-upload-integration.exe", metadata);
  assert.equal(file.id, uploadId);
  assert.equal(file.size, bytes.byteLength);
  assert.match(file.sha256, /^[\da-f]{64}$/i);

  const publicListing = await send("/api/programs", {}, false);
  assert.equal(publicListing.status, 200);
  const publicFile = (await readJson(publicListing)).programs.find((entry) => entry.id === uploadId);
  assert.ok(publicFile, "published R2 file should appear to visitors");
  assert.equal("sha256" in publicFile, false, "public metadata must not expose the private checksum");
  const download = await send(`/api/programs/${uploadId}`, {}, false);
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);

  const replacementBytes = Buffer.alloc(128);
  replacementBytes.write("MZ");
  replacementBytes.write("replacement fixture", 2);
  file = await uploadParts(replacementBytes, "r2-upload-replacement.exe", { ...metadata, title: "R2 replacement" }, uploadId);
  assert.equal(file.id, uploadId, "replacing an EXE must preserve its public record id");
  const replacedDownload = await send(`/api/programs/${uploadId}`, {}, false);
  assert.deepEqual(Buffer.from(await replacedDownload.arrayBuffer()), replacementBytes);

  const edited = await send(`/api/uploads/${uploadId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "R2 metadata edited", status: "hidden" }),
  });
  assert.equal(edited.status, 200);
  assert.equal((await readJson(edited)).file.status, "hidden");
  assert.equal((await send(`/api/programs/${uploadId}`, {}, false)).status, 404, "hidden files must not be downloadable publicly");

  const shown = await send(`/api/uploads/${uploadId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "published" }),
  });
  assert.equal(shown.status, 200);
  const removed = await send(`/api/uploads/${uploadId}`, { method: "DELETE" });
  assert.equal(removed.status, 200);
  uploadId = null;
  const after = await readJson(await send("/api/uploads"));
  assert.deepEqual(after.files.map((entry) => entry.id).sort(), originalIds, "test must leave the R2 upload list unchanged");

  const previousCookie = sessionCookie;
  const logout = await send("/api/admin/session", { method: "DELETE" });
  assert.equal(logout.status, 204, "logout revocation must be persisted in R2");
  sessionCookie = null;
  const replay = await fetch(new URL("/api/admin/session", baseUrl), { headers: { Cookie: previousCookie } });
  assert.equal((await readJson(replay)).authenticated, false, "logged-out sessions must not be replayable");
}

try {
  await run();
  console.log("R2 EXE/admin integration passed: multipart chunks, invalid format rejection, metadata, public download, replacement, hidden/published, delete, logout revocation, and authorization.");
} finally {
  if (uploadSessionId && sessionCookie) {
    await send(`/api/uploads/multipart?${new URLSearchParams({ sessionId: uploadSessionId })}`, { method: "DELETE" }).catch(() => undefined);
  }
  if (uploadId && sessionCookie) await send(`/api/uploads/${uploadId}`, { method: "DELETE" }).catch(() => undefined);
  if (sessionCookie) await send("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
}