import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../../../lib/admin-auth";
import {
  findVideo,
  InvalidThumbnailError,
  MAX_THUMBNAIL_SIZE,
  removeVideoAssets,
  storeThumbnail,
  updateVideo,
  VideoTooLargeError,
  readVideoMedia,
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
  const video = await findVideo(id);
  if (!video) return Response.json({ error: "Видео ёфт нашуд." }, { status: 404 });
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_THUMBNAIL_SIZE)) {
    return Response.json({ error: "Андозаи thumbnail набояд аз 8 МБ зиёд бошад." }, { status: 413 });
  }

  let thumbnail: Awaited<ReturnType<typeof storeThumbnail>> | undefined;
  let updated: StoredVideo | null = null;
  try {
    const filename = new URL(request.url).searchParams.get("filename") ?? "thumbnail";
    thumbnail = await storeThumbnail(request.body, filename);
    updated = await updateVideo(id, { thumbnail });
    if (!updated) {
      await removeVideoAssets([thumbnail]);
      return Response.json({ error: "Видео ҳангоми сабти thumbnail ёфт нашуд." }, { status: 404 });
    }
  } catch (error) {
    if (thumbnail) await removeVideoAssets([thumbnail]).catch(() => undefined);
    if (error instanceof VideoTooLargeError) {
      return Response.json({ error: "Андозаи thumbnail набояд аз 8 МБ зиёд бошад." }, { status: 413 });
    }
    if (error instanceof InvalidThumbnailError) return Response.json({ error: error.message }, { status: 415 });
    console.error("Failed to store a video thumbnail.", error);
    return Response.json({ error: "Thumbnail дар сервер сабт нашуд." }, { status: 500 });
  }

  try {
    await removeVideoAssets([video.thumbnail]);
  } catch (error) {
    console.error("Thumbnail was replaced, but the previous image could not be removed.", error);
    return Response.json({ video: updated, warning: "Thumbnail нав сабт шуд, аммо тасвири кӯҳна пок нашуд." }, { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json({ video: updated }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!(await isAdminRequest(request))) return adminError();
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }
  const { id } = await context.params;
  const video = await findVideo(id);
  if (!video) return Response.json({ error: "Видео ёфт нашуд." }, { status: 404 });
  if (!video.thumbnail) return Response.json({ video }, { headers: { "Cache-Control": "no-store" } });
  const updated = await updateVideo(id, { thumbnail: undefined });
  if (!updated) return Response.json({ error: "Видео ҳангоми тағйир ёфтани thumbnail ёфт нашуд." }, { status: 404 });
  try {
    await removeVideoAssets([video.thumbnail]);
  } catch (error) {
    console.error("Thumbnail metadata was removed, but the image could not be deleted.", error);
    return Response.json({ video: updated, warning: "Thumbnail аз видео ҷудо шуд, аммо файл аз диск пок нашуд." }, { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json({ video: updated }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const video = await findVideo(id);
  if (!video?.thumbnail || (video.status !== "published" && !(await isAdminRequest(request)))) {
    return new Response("Not found", { status: 404 });
  }
  try {
    const bytes = await readVideoMedia(video.thumbnail);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Length": String(bytes.byteLength),
        "Content-Type": video.thumbnail.mimeType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": video.status === "published" ? "public, max-age=3600" : "private, no-store",
      },
    });
  } catch (error) {
    console.error("Failed to read a video thumbnail.", error);
    return new Response("Thumbnail unavailable", { status: 500 });
  }
}
