import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../../../lib/admin-auth";
import {
  findVideo,
  InvalidVideoError,
  videoMediaSize,
  videoMediaStream,
  MAX_VIDEO_SIZE,
  removeVideoAssets,
  storeVideoFile,
  VideoContentLengthRequiredError,
  updateVideo,
  VideoTooLargeError,
  type StoredVideo,
} from "../../../../lib/videos-store";

type RouteContext = { params: Promise<{ id: string }> };

function adminError() {
  if (!isAdminConfigured()) return Response.json({ error: "Калиди сервер танзим нашудааст." }, { status: 503 });
  return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
}

export async function PUT(request: Request, context: RouteContext) {
  if (!(await isAdminRequest(request))) return adminError();
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }

  const { id } = await context.params;
  const existing = await findVideo(id);
  if (!existing) return Response.json({ error: "Видео ёфт нашуд." }, { status: 404 });
  const contentLength = request.headers.get("content-length");
  let expectedSize: number | undefined;
  if (contentLength !== null) {
    expectedSize = Number(contentLength);
    if (!/^\d+$/.test(contentLength) || !Number.isSafeInteger(expectedSize)) {
      return Response.json({ error: "Андозаи дархост нодуруст аст." }, { status: 400 });
    }
    if (expectedSize > MAX_VIDEO_SIZE) {
      return Response.json({ error: "Андозаи видео набояд аз 1 ГБ зиёд бошад." }, { status: 413 });
    }
  }

  let file: Awaited<ReturnType<typeof storeVideoFile>> | undefined;
  let updated: StoredVideo | null = null;
  try {
    const filename = new URL(request.url).searchParams.get("filename") ?? "";
    file = await storeVideoFile(request.body, filename, expectedSize);
    updated = await updateVideo(id, { file });
    if (!updated) {
      await removeVideoAssets([file]);
      return Response.json({ error: "Видео ҳангоми иваз кардани файл ёфт нашуд." }, { status: 404 });
    }
  } catch (error) {
    if (file) await removeVideoAssets([file]).catch(() => undefined);
    if (error instanceof VideoTooLargeError) {
      return Response.json({ error: "Андозаи видео набояд аз 1 ГБ зиёд бошад." }, { status: 413 });
    }
    if (error instanceof VideoContentLengthRequiredError) {
      return Response.json({ error: "Дархост бояд Content-Length дошта бошад." }, { status: 411 });
    }
    if (error instanceof InvalidVideoError) return Response.json({ error: error.message }, { status: 415 });
    console.error("Failed to replace a video file.", error);
    return Response.json({ error: "Файли видеоро иваз кардан нашуд." }, { status: 500 });
  }

  try {
    await removeVideoAssets([existing.file]);
  } catch (error) {
    console.error("Video was replaced, but the previous media file could not be removed.", error);
    return Response.json({ video: updated, warning: "Видео иваз шуд, аммо файли кӯҳна аз диск пок нашуд." }, { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json({ video: updated }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const video = await findVideo(id);
  if (!video || (video.status !== "published" && !(await isAdminRequest(request)))) {
    return new Response("Not found", { status: 404 });
  }

  try {
    const size = await videoMediaSize(video.file);
    const range = request.headers.get("range");
    let start = 0;
    let end = size - 1;
    let status = 200;

    if (range) {
      const match = range.match(/^bytes=(\d*)-(\d*)$/);
      if (!match || size === 0) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      if (!match[1]) {
        const suffixLength = Number(match[2]);
        if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
          return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
        }
        start = Math.max(0, size - suffixLength);
      } else {
        start = Number(match[1]);
        if (match[2]) end = Number(match[2]);
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      }
      end = Math.min(end, size - 1);
      status = 206;
    }

    const headers = new Headers({
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
      "Content-Type": video.file.mimeType,
      "Content-Disposition": `inline; filename="${video.file.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(video.file.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": video.status === "published" ? "public, max-age=3600" : "private, no-store",
    });
    if (status === 206) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    const stream = await videoMediaStream(video.file, start, end);
    return new Response(stream, { status, headers });
  } catch (error) {
    console.error("Failed to stream a video.", error);
    return new Response("Video unavailable", { status: 500 });
  }
}
