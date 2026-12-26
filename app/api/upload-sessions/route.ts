import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../lib/admin-auth";
import { beginChunkUpload, MAX_EXE_SIZE, type ChunkUploadKind, type ChunkUploadMetadata } from "../../lib/chunked-uploads";
import { MAX_VIDEO_SIZE, findVideo } from "../../lib/videos-store";

function authorize(request: Request) {
  if (!isAdminConfigured()) return Response.json({ error: "Калиди админ танзим нашудааст." }, { status: 503 });
  if (!isAdminRequest(request)) return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
  return null;
}

export async function POST(request: Request) {
  const authError = await authorize(request);
  if (authError) return authError;
  if (!isSameOriginMutation(request)) return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });

  try {
    const body = await request.json() as { kind?: string; filename?: string; size?: number; metadata?: ChunkUploadMetadata };
    const kind = body.kind as ChunkUploadKind;
    const filename = typeof body.filename === "string" ? body.filename : "";
    const size = Number(body.size);
    const metadata = body.metadata ?? {};
    if (!Number.isSafeInteger(size) || size <= 0 || !filename || filename.length > 200) {
      return Response.json({ error: "Номи файл ё андозаи он нодуруст аст." }, { status: 400 });
    }
    if (kind === "exe") {
      if (!filename.toLowerCase().endsWith(".exe")) return Response.json({ error: "Танҳо файлҳои .exe қабул мешаванд." }, { status: 415 });
      if (size > MAX_EXE_SIZE) return Response.json({ error: "Андозаи EXE набояд аз 4 ГБ зиёд бошад." }, { status: 413 });
    } else if (kind === "video") {
      if (size > MAX_VIDEO_SIZE) return Response.json({ error: "Андозаи видео набояд аз 1 ГБ зиёд бошад." }, { status: 413 });
      const extension = filename.match(/\.([a-z\d]+)$/i)?.[1]?.toLowerCase();
      if (extension !== "mp4" && extension !== "webm") return Response.json({ error: "Танҳо видеоҳои MP4 ё WebM қабул мешаванд." }, { status: 415 });
      if (!metadata.title?.trim() || metadata.title.length > 120 || (metadata.description?.length ?? 0) > 2000
        || (metadata.status !== "published" && metadata.status !== "hidden")) {
        return Response.json({ error: "Ном, тавсиф ё ҳолати видео нодуруст аст." }, { status: 400 });
      }
      metadata.extension = extension;
      metadata.mimeType = extension === "mp4" ? "video/mp4" : "video/webm";
      if (metadata.replaceVideoId && !(await findVideo(metadata.replaceVideoId))) {
        return Response.json({ error: "Видеои таҳриршаванда ёфт нашуд." }, { status: 404 });
      }
    } else {
      return Response.json({ error: "Навъи upload нодуруст аст." }, { status: 400 });
    }

    const upload = await beginChunkUpload({ kind, filename, size, metadata });
    return Response.json(upload, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not start a Cloudflare multipart upload.", error);
    return Response.json({ error: error instanceof Error ? error.message : "Боркунӣ оғоз нашуд." }, { status: 500 });
  }
}
