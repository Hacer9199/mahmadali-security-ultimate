import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../../lib/admin-auth";
import { deleteVideo, findVideo, removeVideoAssets, updateVideo, type VideoStatus } from "../../../lib/videos-store";

type RouteContext = { params: Promise<{ id: string }> };

function adminError() {
  if (!isAdminConfigured()) return Response.json({ error: "Калиди сервер танзим нашудааст." }, { status: 503 });
  return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
}

function validStatus(value: unknown): value is VideoStatus {
  return value === "published" || value === "hidden";
}

export async function PATCH(request: Request, context: RouteContext) {
  if (!(await isAdminRequest(request))) return adminError();
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Маълумоти таҳрири видео нодуруст аст." }, { status: 400 });
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Response.json({ error: "Маълумоти таҳрири видео нодуруст аст." }, { status: 400 });
  }
  const data = input as { title?: unknown; description?: unknown; status?: unknown };
  const update: { title?: string; description?: string; status?: VideoStatus } = {};
  if ("title" in data) {
    if (typeof data.title !== "string" || !data.title.trim() || data.title.trim().length > 120) {
      return Response.json({ error: "Номи видео бояд аз 1 то 120 аломат бошад." }, { status: 400 });
    }
    update.title = data.title.trim();
  }
  if ("description" in data) {
    if (typeof data.description !== "string" || data.description.trim().length > 2000) {
      return Response.json({ error: "Тавсифи видео аз ҳад дароз аст." }, { status: 400 });
    }
    update.description = data.description.trim();
  }
  if ("status" in data) {
    if (!validStatus(data.status)) return Response.json({ error: "Ҳолати видео нодуруст аст." }, { status: 400 });
    update.status = data.status;
  }
  if (Object.keys(update).length === 0) return Response.json({ error: "Ягон тағйирот ворид нашудааст." }, { status: 400 });

  const { id } = await context.params;
  const video = await updateVideo(id, update);
  if (!video) return Response.json({ error: "Видео ёфт нашуд." }, { status: 404 });
  return Response.json({ video }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request, context: RouteContext) {
  if (!(await isAdminRequest(request))) return adminError();
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }

  const { id } = await context.params;
  const deleted = await deleteVideo(id);
  if (!deleted) return Response.json({ error: "Видео ёфт нашуд." }, { status: 404 });
  try {
    await removeVideoAssets([deleted.file, deleted.thumbnail]);
  } catch (error) {
    console.error("Video metadata was deleted, but media cleanup failed.", error);
    return Response.json({ error: "Сабти видео нест шуд, аммо файл аз диск пурра пок нашуд." }, { status: 500 });
  }
  return Response.json({ deleted: true }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const video = await findVideo(id);
  if (!video || (video.status !== "published" && !(await isAdminRequest(request)))) {
    return Response.json({ error: "Видео ёфт нашуд." }, { status: 404 });
  }
  return Response.json({ video }, { headers: { "Cache-Control": "no-store" } });
}
