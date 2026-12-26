import assert from "node:assert/strict";
import { unlink, readFile } from "node:fs/promises";
import path from "node:path";

const baseUrl = process.env.ADMIN_TEST_URL ?? "http://localhost:3000";
const localEnv = await readFile(new URL("../.env.local", import.meta.url), "utf8").catch(() => "");
const localToken = localEnv
  .split(/\r?\n/)
  .find((line) => /^\s*UPLOAD_ADMIN_TOKEN\s*=/.test(line))
  ?.replace(/^\s*UPLOAD_ADMIN_TOKEN\s*=\s*/, "")
  .trim()
  .replace(/^(?:"(.*)"|'(.*)')$/, (_match, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted);
const token = process.env.ADMIN_TEST_TOKEN ?? localToken;
if (!token || token.length < 32) {
  throw new Error("Set ADMIN_TEST_TOKEN or UPLOAD_ADMIN_TOKEN in .env.local to a key of at least 32 characters before running this test.");
}

const origin = new URL(baseUrl).origin;
let sessionCookie = null;
let createdPostId = null;
let createdExeId = null;

async function removeTestExe() {
  if (!createdExeId) return;
  const uploadsDirectory = path.join(process.cwd(), "data", "uploads");
  await Promise.all([".exe", ".json"].map(async (extension) => {
    try {
      await unlink(path.join(uploadsDirectory, `${createdExeId}${extension}`));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }));
  createdExeId = null;
}

async function send(path, options = {}, withSession = true) {
  const headers = new Headers(options.headers ?? {});
  if (["POST", "PUT", "PATCH", "DELETE"].includes((options.method ?? "GET").toUpperCase()) && !headers.has("origin")) {
    headers.set("Origin", origin);
  }
  if (withSession && sessionCookie) headers.set("Cookie", sessionCookie);
  return fetch(new URL(path, baseUrl), { ...options, headers, redirect: "manual" });
}

async function json(response) {
  return response.json();
}

async function run() {
  const initialSession = await send("/api/admin/session", {}, false);
  assert.equal(initialSession.status, 200);
  assert.equal((await json(initialSession)).authenticated, false);

  const deniedUploads = await send("/api/uploads", {}, false);
  assert.equal(deniedUploads.status, 401, "uploads must require an admin session");

  const deniedPosts = await send("/api/posts", { method: "POST", body: new FormData() }, false);
  assert.equal(deniedPosts.status, 401, "post creation must require an admin session");

  const invalidLoginForm = new FormData();
  invalidLoginForm.set("key", "invalid-test-key-that-is-long-enough");
  const invalidLogin = await send("/api/admin/session", { method: "POST", body: invalidLoginForm }, false);
  assert.equal(invalidLogin.status, 303);
  assert.match(invalidLogin.headers.get("location") ?? "", /login=invalid/);

  const proxiedLoginForm = new FormData();
  proxiedLoginForm.set("key", token);
  const proxiedLogin = await send("/api/admin/session", {
    method: "POST",
    headers: {
      Origin: "https://site.example",
      "X-Forwarded-Host": "site.example",
      "X-Forwarded-Proto": "https",
    },
    body: proxiedLoginForm,
  }, false);
  assert.equal(proxiedLogin.status, 303, "same-origin login behind a reverse proxy should be accepted");
  assert.equal(proxiedLogin.headers.get("location"), "/admin?login=success", "login redirects should stay on the public host");

  const loginForm = new FormData();
  loginForm.set("key", token);
  const login = await send("/api/admin/session", { method: "POST", body: loginForm }, false);
  assert.equal(login.status, 303, "valid admin key should establish a session");
  const setCookie = login.headers.get("set-cookie");
  assert.ok(setCookie?.includes("HttpOnly"), "session cookie must be HttpOnly");
  assert.match(setCookie ?? "", /SameSite=Lax/);
  sessionCookie = setCookie?.split(";", 1)[0] ?? null;
  assert.ok(sessionCookie, "login must return a session cookie");

  const authenticated = await send("/api/admin/session");
  assert.equal((await json(authenticated)).authenticated, true);
  const existingUploads = await send("/api/uploads");
  assert.equal(existingUploads.status, 200, "existing EXE storage must remain accessible");
  const previousUploadIds = (await json(existingUploads)).files.map((file) => file.id).sort();
  assert.ok(Array.isArray(previousUploadIds));

  const exeBytes = Buffer.alloc(64);
  exeBytes.write("MZ");
  const exeUpload = await send(`/api/uploads?${new URLSearchParams({ filename: "admin-api-integration.exe" })}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: exeBytes,
  });
  assert.equal(exeUpload.status, 201, "authorized EXE uploads should succeed");
  const uploadedExe = (await json(exeUpload)).file;
  assert.equal(uploadedExe.name, "admin-api-integration.exe");
  createdExeId = uploadedExe.id;

  const invalidImageForm = new FormData();
  invalidImageForm.set("title", "Invalid image test");
  invalidImageForm.set("body", "This should be rejected.");
  invalidImageForm.set("status", "draft");
  invalidImageForm.set("image", new Blob(["not an image"], { type: "image/png" }), "invalid.png");
  const invalidImage = await send("/api/posts", { method: "POST", body: invalidImageForm });
  assert.equal(invalidImage.status, 415, "invalid image content must be rejected");

  const createForm = new FormData();
  createForm.set("title", "Admin API integration check");
  createForm.set("body", "Temporary post used to verify server storage and publishing.");
  createForm.set("status", "draft");
  createForm.set(
    "image",
    new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXxkAAAAASUVORK5CYII=", "base64")], { type: "image/png" }),
    "integration.png",
  );
  createForm.set("attachment", new Blob(["temporary integration attachment"], { type: "text/plain" }), "integration.txt");
  const createdResponse = await send("/api/posts", { method: "POST", body: createForm });
  assert.equal(createdResponse.status, 201);
  let post = (await json(createdResponse)).post;
  createdPostId = post.id;
  assert.ok(post.image?.id, "image upload should be saved with the post");
  assert.ok(post.attachment?.id, "file upload should be saved with the post");
  assert.equal(post.status, "draft");

  const publicDrafts = await send("/api/posts", {}, false);
  assert.equal(publicDrafts.status, 200);
  assert.equal((await json(publicDrafts)).posts.some((item) => item.id === createdPostId), false, "draft must not be public");

  const editForm = new FormData();
  editForm.set("title", "Admin API integration check — edited");
  editForm.set("body", "Edited post remains stored on the server.");
  editForm.set("status", "draft");
  const editedResponse = await send(`/api/posts/${createdPostId}`, { method: "PUT", body: editForm });
  assert.equal(editedResponse.status, 200);
  post = (await json(editedResponse)).post;
  assert.match(post.title, /edited/);
  assert.ok(post.image?.id && post.attachment?.id, "editing text should preserve existing uploads");

  const publishResponse = await send(`/api/posts/${createdPostId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "published" }),
  });
  assert.equal(publishResponse.status, 200);
  assert.equal((await json(publishResponse)).post.status, "published");

  const publishedFromAnotherDevice = await send("/api/posts", {}, false);
  assert.ok((await json(publishedFromAnotherDevice)).posts.some((item) => item.id === createdPostId));
  const imageResponse = await send(`/api/media/${post.image.id}`, {}, false);
  assert.equal(imageResponse.status, 200);
  assert.equal(imageResponse.headers.get("content-type"), "image/png");
  const attachmentResponse = await send(`/api/media/${post.attachment.id}`, {}, false);
  assert.equal(attachmentResponse.status, 200);
  assert.equal(attachmentResponse.headers.get("content-type"), "application/octet-stream");
  assert.match(await attachmentResponse.text(), /temporary integration attachment/);

  const foreignOrigin = await send(`/api/posts/${createdPostId}`, {
    method: "PATCH",
    headers: { Origin: "https://attacker.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ status: "draft" }),
  });
  assert.equal(foreignOrigin.status, 403, "cross-origin state changes must be rejected");

  const deleteResponse = await send(`/api/posts/${createdPostId}`, { method: "DELETE" });
  assert.equal(deleteResponse.status, 200);
  assert.equal((await json(deleteResponse)).deleted, true);
  createdPostId = null;

  const afterDelete = await send("/api/posts", {}, false);
  assert.equal((await json(afterDelete)).posts.some((item) => item.id === post.id), false);
  const removedMedia = await send(`/api/media/${post.image.id}`, {}, false);
  assert.equal(removedMedia.status, 404, "media for deleted posts should be removed");

  await removeTestExe();
  const uploadsAfterCleanup = await send("/api/uploads");
  const remainingUploadIds = (await json(uploadsAfterCleanup)).files.map((file) => file.id).sort();
  assert.deepEqual(remainingUploadIds, previousUploadIds, "the integration test must preserve pre-existing uploads");

  const logout = await send("/api/admin/session", { method: "DELETE" });
  assert.equal(logout.status, 204);
  sessionCookie = null;
  const loggedOut = await send("/api/admin/session", {}, false);
  assert.equal((await json(loggedOut)).authenticated, false);
  const deniedAfterLogout = await send("/api/uploads", {}, false);
  assert.equal(deniedAfterLogout.status, 401);
}

try {
  await run();
  console.log("Admin API integration checks passed: login/logout, protected endpoints, image/file/EXE upload, CRUD, publish visibility, persistence, and preservation of existing uploads.");
} finally {
  if (createdPostId && sessionCookie) {
    await send(`/api/posts/${createdPostId}`, { method: "DELETE" }).catch(() => undefined);
  }
  await removeTestExe();
  if (sessionCookie) {
    await send("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
  }
}
