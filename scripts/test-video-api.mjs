import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const baseUrl = process.env.VIDEO_TEST_URL ?? process.argv[2] ?? "http://localhost:3000";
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
let createdVideoId = null;
let createdChunkedVideoId = null;
let chunkUploadSessionId = null;
let initialAdminVideoIds = [];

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

function makeMp4(byte = 0x41) {
  const bytes = Buffer.alloc(64, byte);
  bytes.writeUInt32BE(bytes.length, 0);
  bytes.write("ftyp", 4);
  bytes.write("isom", 8);
  bytes.writeUInt32BE(0x200, 12);
  return bytes;
}

async function run() {
  const unauthorized = await send("/api/videos", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: makeMp4(),
  }, false);
  assert.equal(unauthorized.status, 401, "video upload must require admin authentication");

  const loginForm = new FormData();
  loginForm.set("key", token);
  const login = await send("/api/admin/session", { method: "POST", body: loginForm }, false);
  assert.equal(login.status, 303, "admin login must succeed with configured key");
  sessionCookie = login.headers.get("set-cookie")?.split(";", 1)[0] ?? null;
  assert.ok(sessionCookie, "admin login must set a session cookie");

  const initialAdminResponse = await send("/api/videos");
  assert.equal(initialAdminResponse.status, 200);
  initialAdminVideoIds = (await json(initialAdminResponse)).videos.map((video) => video.id).sort();

  const invalidParameters = new URLSearchParams({ title: "Invalid test", description: "Bad signature", filename: "invalid.mp4", status: "hidden" });
  const invalidVideo = await send(`/api/videos?${invalidParameters}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: Buffer.from("not a video"),
  });
  assert.equal(invalidVideo.status, 415, "video with invalid signature must be rejected");

  const createParameters = new URLSearchParams({
    title: "Temporary video integration check",
    description: "Verifies video upload, public visibility and cleanup.",
    filename: "integration-check.mp4",
    status: "hidden",
  });
  const createdResponse = await send(`/api/videos?${createParameters}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: makeMp4(),
  });
  assert.equal(createdResponse.status, 201);
  let video = (await json(createdResponse)).video;
  createdVideoId = video.id;
  assert.equal(video.status, "hidden");

  const thumbnailBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXxkAAAAASUVORK5CYII=", "base64");
  const thumbnailResponse = await send(`/api/videos/${createdVideoId}/thumbnail?filename=poster.png`, {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: thumbnailBytes,
  });
  assert.equal(thumbnailResponse.status, 200, "valid thumbnail should be stored for an admin");
  video = (await json(thumbnailResponse)).video;
  assert.ok(video.thumbnail?.id);

  const guestHiddenVideos = await send("/api/videos", {}, false);
  assert.equal(guestHiddenVideos.status, 200);
  assert.equal((await json(guestHiddenVideos)).videos.some((item) => item.id === createdVideoId), false, "hidden videos must not appear publicly");
  assert.equal((await send(`/api/videos/${createdVideoId}/media`, {}, false)).status, 404, "hidden video media must not be public");
  assert.equal((await send(`/api/videos/${createdVideoId}/thumbnail`, {}, false)).status, 404, "hidden thumbnails must not be public");

  const publishResponse = await send(`/api/videos/${createdVideoId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "published" }),
  });
  assert.equal(publishResponse.status, 200);
  video = (await json(publishResponse)).video;

  const guestVideos = await send("/api/videos", {}, false);
  assert.ok((await json(guestVideos)).videos.some((item) => item.id === createdVideoId), "published video must be visible to guests");
  const rangeResponse = await send(`/api/videos/${createdVideoId}/media`, { headers: { Range: "bytes=0-15" } }, false);
  assert.equal(rangeResponse.status, 206, "video playback must support byte-range requests");
  assert.equal(rangeResponse.headers.get("content-range"), `bytes 0-15/${video.file.size}`);
  assert.equal((await rangeResponse.arrayBuffer()).byteLength, 16);
  const publicThumbnail = await send(`/api/videos/${createdVideoId}/thumbnail`, {}, false);
  assert.equal(publicThumbnail.status, 200);
  assert.equal(publicThumbnail.headers.get("content-type"), "image/png");

  const foreignOrigin = await send(`/api/videos/${createdVideoId}`, {
    method: "PATCH",
    headers: { Origin: "https://attacker.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ status: "hidden" }),
  });
  assert.equal(foreignOrigin.status, 403, "cross-origin video changes must be rejected");

  const editResponse = await send(`/api/videos/${createdVideoId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Temporary video integration check — edited", description: "Updated from the API test." }),
  });
  assert.equal(editResponse.status, 200);
  video = (await json(editResponse)).video;
  assert.match(video.title, /edited/);

  const replaceResponse = await send(`/api/videos/${createdVideoId}/media?filename=replacement.mp4`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: makeMp4(0x52),
  });
  assert.equal(replaceResponse.status, 200, "admin must be able to replace a video file");
  video = (await json(replaceResponse)).video;
  const replacedRange = await send(`/api/videos/${createdVideoId}/media`, { headers: { Range: "bytes=0-15" } }, false);
  assert.equal(replacedRange.status, 206);
  assert.equal((await replacedRange.arrayBuffer()).byteLength, 16);

  const hideResponse = await send(`/api/videos/${createdVideoId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "hidden" }),
  });
  assert.equal(hideResponse.status, 200);
  assert.equal((await send("/api/videos", {}, false)).status, 200);
  assert.equal((await json(await send("/api/videos", {}, false))).videos.some((item) => item.id === createdVideoId), false);

  const homeResponse = await send("/", {}, false);
  assert.equal(homeResponse.status, 200);
  assert.match(await homeResponse.text(), /id="videos-grid"/, "home must include the latest-video section");
  const videosPage = await send("/videos", {}, false);
  assert.equal(videosPage.status, 200, "the dedicated videos page must be available");

  const deleteResponse = await send(`/api/videos/${createdVideoId}`, { method: "DELETE" });
  assert.equal(deleteResponse.status, 200);
  assert.equal((await json(deleteResponse)).deleted, true);
  const deletedVideoId = createdVideoId;
  assert.equal((await send(`/api/videos/${deletedVideoId}`, {}, false)).status, 404, "deleted video details must no longer be readable");
  assert.equal((await send(`/api/videos/${deletedVideoId}/media`, {}, false)).status, 404, "deleted video media must no longer be readable");
  assert.equal((await send(`/api/videos/${deletedVideoId}/thumbnail`, {}, false)).status, 404, "deleted thumbnail must no longer be readable");
  createdVideoId = null;

  const chunkedFile = makeMp4(0x5a);
  const chunkedStart = await send("/api/upload-sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind: "video",
      filename: "chunked-integration-check.mp4",
      size: chunkedFile.length,
      metadata: {
        title: "Temporary chunked video integration check",
        description: "Verifies Cloudflare multipart upload and public persistence.",
        status: "published",
      },
    }),
  });
  assert.equal(chunkedStart.status, 201, "chunked upload session must be created for large-file uploads");
  const chunkedSession = await json(chunkedStart);
  chunkUploadSessionId = chunkedSession.id;

  const chunkedPart = await send(`/api/upload-sessions/${chunkUploadSessionId}?partNumber=1`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream", "X-Upload-Part-Size": String(chunkedFile.length) },
    body: chunkedFile,
  });
  assert.equal(chunkedPart.status, 200, "multipart upload part must be stored in R2");
  const part = await json(chunkedPart);

  const chunkedComplete = await send(`/api/upload-sessions/${chunkUploadSessionId}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parts: [{ partNumber: 1, etag: part.etag }] }),
  });
  assert.equal(chunkedComplete.status, 200, "multipart video upload must complete and persist metadata");
  const chunkedVideo = (await json(chunkedComplete)).video;
  createdChunkedVideoId = chunkedVideo.id;
  chunkUploadSessionId = null;
  assert.equal(chunkedVideo.status, "published");
  assert.ok((await json(await send("/api/videos", {}, false))).videos.some((item) => item.id === createdChunkedVideoId));

  const chunkedDelete = await send(`/api/videos/${createdChunkedVideoId}`, { method: "DELETE" });
  assert.equal(chunkedDelete.status, 200, "chunked test video must be removable after verification");
  createdChunkedVideoId = null;

  const afterDelete = (await json(await send("/api/videos"))).videos.map((item) => item.id).sort();
  assert.deepEqual(afterDelete, initialAdminVideoIds, "test must preserve every pre-existing video record");

  const logout = await send("/api/admin/session", { method: "DELETE" });
  assert.equal(logout.status, 204);
  sessionCookie = null;
  console.log("Video API integration checks passed: admin authorization, MP4 validation/upload, thumbnail, publish/hide, public reads, range streaming, edit/replace/delete and preservation of existing videos.");
}

try {
  await run();
} finally {
  if (createdVideoId && sessionCookie) {
    await send(`/api/videos/${createdVideoId}`, { method: "DELETE" }).catch(() => undefined);
  }
  if (createdChunkedVideoId && sessionCookie) {
    await send(`/api/videos/${createdChunkedVideoId}`, { method: "DELETE" }).catch(() => undefined);
  }
  if (chunkUploadSessionId && sessionCookie) {
    await send(`/api/upload-sessions/${chunkUploadSessionId}`, { method: "DELETE" }).catch(() => undefined);
  }
  if (sessionCookie) await send("/api/admin/session", { method: "DELETE" }).catch(() => undefined);
}
