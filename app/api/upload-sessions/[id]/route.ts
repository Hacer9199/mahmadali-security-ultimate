import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../../lib/admin-auth";
import { cancelChunkUpload, UPLOAD_PART_SIZE, uploadChunk } from "../../../lib/chunked-uploads";

type RouteContext = { params: Promise<{ id: string }> };

async function authorize(request: Request) {
  if (!isAdminConfigured()) return Response.json({ error: "Калиди админ танзим нашудааст." }, { status: 503 });
  if (!(await isAdminRequest(request))) return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
  if (!isSameOriginMutation(request)) return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  return null;
}

export async function PUT(request: Request, context: RouteContext) {
  const authError = await authorize(request);
  if (authError) return authError;
  const { id } = await context.params;
  const partNumber = Number(new URL(request.url).searchParams.get("partNumber"));
  const contentLength = Number(request.headers.get("content-length") ?? request.headers.get("x-upload-part-size"));
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0 || contentLength > UPLOAD_PART_SIZE) {
    return Response.json({ error: "Андозаи қисми upload нодуруст аст." }, { status: 400 });
  }
  try {
    return Response.json(await uploadChunk(id, partNumber, request.body, contentLength), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Қисми файл сабт нашуд." }, { status: 400 });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const authError = await authorize(request);
  if (authError) return authError;
  try {
    const { id } = await context.params;
    return Response.json({ cancelled: await cancelChunkUpload(id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not cancel Cloudflare multipart upload.", error);
    return Response.json({ error: "Боркунии нопурра қатъ карда нашуд." }, { status: 500 });
  }
}
