import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../../lib/admin-auth";
import {
  beginMultipartUpload,
  getUploadsBucket,
  isUploadId,
  MAX_UPLOAD_SIZE,
  UPLOAD_PART_SIZE,
  UploadFileValidationError,
  UploadStorageUnavailableError,
  storeMultipartUploadPart,
  cancelMultipartUpload,
  validateUploadMetadata,
  DEFAULT_UPLOAD_CATEGORY,
} from "../../../lib/uploads-store";

async function authorize(request: Request) {
  if (!isAdminConfigured()) return Response.json({ error: "Танзимоти админ дар сервер пурра нест." }, { status: 503 });
  if (!(await isAdminRequest(request))) return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
  if (!isSameOriginMutation(request)) return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  return null;
}

async function readPart(request: Request) {
  if (!request.body) throw new UploadFileValidationError("Қисми файл холӣ аст.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > UPLOAD_PART_SIZE) {
        await reader.cancel();
        throw new UploadFileValidationError("Қисми боркунӣ аз ҳадди иҷозатшуда калон аст.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return data;
}

export async function POST(request: Request) {
  const authError = await authorize(request);
  if (authError) return authError;
  if (!getUploadsBucket()) return Response.json({ error: "R2 нигоҳдорӣ танзим нашудааст." }, { status: 503 });

  const value: unknown = await request.json().catch(() => null);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return Response.json({ error: "Маълумоти файл нодуруст аст." }, { status: 400 });
  }
  const input = value as Record<string, unknown>;
  if (typeof input.filename !== "string" || !Number.isSafeInteger(input.size) || Number(input.size) < 2 || Number(input.size) > MAX_UPLOAD_SIZE) {
    return Response.json({ error: "Номи файл ё андозаи файл нодуруст аст (ҳадди аксар 4 ГБ)." }, { status: 400 });
  }
  if (input.replaceId !== undefined && (typeof input.replaceId !== "string" || !isUploadId(input.replaceId))) {
    return Response.json({ error: "Рақами файли ивазшаванда нодуруст аст." }, { status: 400 });
  }

  const filename = input.filename.replace(/[\\/\u0000-\u001f\u007f]/g, "").slice(0, 160);
  const metadata = validateUploadMetadata(
    { title: input.title, description: input.description, category: input.category },
    { title: filename.replace(/\.exe$/i, ""), description: "", category: DEFAULT_UPLOAD_CATEGORY },
  );
  if (!metadata) return Response.json({ error: "Номи барнома, тавсиф ё категория нодуруст аст." }, { status: 400 });

  try {
    const upload = await beginMultipartUpload({
      filename,
      size: Number(input.size),
      metadata,
      ...(typeof input.replaceId === "string" ? { replaceId: input.replaceId } : {}),
    });
    return Response.json(upload, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof UploadFileValidationError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof UploadStorageUnavailableError) return Response.json({ error: error.message }, { status: 503 });
    console.error("Failed to start R2 multipart upload.", error);
    return Response.json({ error: "Боркунии R2 оғоз нашуд." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const authError = await authorize(request);
  if (authError) return authError;
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("sessionId") ?? "";
  const partNumber = Number(url.searchParams.get("partNumber"));
  if (!isUploadId(sessionId) || !Number.isSafeInteger(partNumber) || partNumber < 1) {
    return Response.json({ error: "Параметрҳои қисмати файл нодурустанд." }, { status: 400 });
  }

  try {
    const data = await readPart(request);
    const result = await storeMultipartUploadPart(sessionId, partNumber, data);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof UploadFileValidationError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof UploadStorageUnavailableError) return Response.json({ error: error.message }, { status: 503 });
    console.error("Failed to store R2 multipart part.", error);
    return Response.json({ error: "Қисми файл дар R2 сабт нашуд." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const authError = await authorize(request);
  if (authError) return authError;
  const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
  if (!isUploadId(sessionId)) return Response.json({ error: "Сессияи боркунӣ нодуруст аст." }, { status: 400 });
  try {
    await cancelMultipartUpload(sessionId);
    return Response.json({ cancelled: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to cancel R2 multipart upload.", error);
    return Response.json({ error: "Боркунии нопурра бекор карда нашуд." }, { status: 500 });
  }
}