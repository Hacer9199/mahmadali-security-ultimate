import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../../../lib/admin-auth";
import {
  completeMultipartUpload,
  isUploadId,
  UploadFileValidationError,
  UploadStorageUnavailableError,
} from "../../../../lib/uploads-store";

export async function POST(request: Request) {
  if (!isAdminConfigured()) return Response.json({ error: "Танзимоти админ дар сервер пурра нест." }, { status: 503 });
  if (!(await isAdminRequest(request))) return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
  if (!isSameOriginMutation(request)) return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });

  const value: unknown = await request.json().catch(() => null);
  const sessionId = typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>).sessionId
    : null;
  if (typeof sessionId !== "string" || !isUploadId(sessionId)) {
    return Response.json({ error: "Сессияи боркунӣ нодуруст аст." }, { status: 400 });
  }

  try {
    const file = await completeMultipartUpload(sessionId);
    return Response.json({ file }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof UploadFileValidationError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof UploadStorageUnavailableError) return Response.json({ error: error.message }, { status: 503 });
    console.error("Failed to complete R2 multipart upload.", error);
    return Response.json({ error: "Файлро дар нигоҳдории сервер сабт кардан нашуд." }, { status: 500 });
  }
}