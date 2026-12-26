import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../../../lib/admin-auth";
import { completeChunkUpload } from "../../../../lib/chunked-uploads";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  if (!isAdminConfigured()) return Response.json({ error: "Калиди админ танзим нашудааст." }, { status: 503 });
  if (!(await isAdminRequest(request))) return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
  if (!isSameOriginMutation(request)) return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });

  try {
    const body = await request.json() as { parts?: Array<{ partNumber: number; etag: string }> };
    const { id } = await context.params;
    const result = await completeChunkUpload(id, body.parts ?? []);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not complete Cloudflare multipart upload.", error);
    return Response.json({ error: error instanceof Error ? error.message : "Боркунӣ анҷом дода нашуд." }, { status: 400 });
  }
}
