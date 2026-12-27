import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { getCloudflareContext } from "@opennextjs/cloudflare";

export const MAX_UPLOAD_SIZE = 4 * 1024 * 1024 * 1024;
export const DEFAULT_UPLOAD_CATEGORY = "Барномаи боршуда";

export type UploadStatus = "published" | "hidden";

export type UploadRecord = {
  id: string;
  name: string;
  title: string;
  description: string;
  category: string;
  status: UploadStatus;
  size: number;
  sha256: string;
  createdAt: string;
  objectKey?: string;
};

export type UploadMetadata = Pick<UploadRecord, "title" | "description" | "category">;

export const uploadsDirectory = path.join(process.cwd(), "data", "uploads");
export const UPLOAD_PART_SIZE = 16 * 1024 * 1024;
const R2_RECORD_PREFIX = "uploaded-programs/records/";
const R2_SESSION_PREFIX = "uploaded-programs/sessions/";
const R2_FILE_PREFIX = "uploaded-programs/files/";

type R2ObjectBody = { body: ReadableStream<Uint8Array> | null; size: number; text(): Promise<string> };
type R2UploadedPart = { partNumber: number; etag: string };
type R2MultipartUpload = {
  uploadId: string;
  uploadPart(partNumber: number, value: ArrayBuffer | ArrayBufferView | string | ReadableStream<Uint8Array>): Promise<R2UploadedPart>;
  complete(parts: R2UploadedPart[]): Promise<unknown>;
  abort(): Promise<void>;
};
type UploadsBucket = {
  get(key: string, options?: unknown): Promise<R2ObjectBody | null>;
  put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array>, options?: unknown): Promise<unknown>;
  delete(key: string | string[]): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{ objects: Array<{ key: string }>; truncated: boolean; cursor?: string }>;
  createMultipartUpload(key: string, options?: unknown): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
};

type UploadSession = {
  id: string;
  uploadId: string;
  objectKey: string;
  filename: string;
  expectedSize: number;
  metadata: UploadMetadata;
  replacement: boolean;
  parts: Array<R2UploadedPart & { size: number }>;
};

export class UploadStorageUnavailableError extends Error {}
export class UploadFileValidationError extends Error {}

export function getUploadsBucket(): UploadsBucket | null {
  try {
    const env = getCloudflareContext().env as unknown as Record<string, unknown>;
    const bucket = env.UPLOADS;
    return bucket && typeof bucket === "object" ? bucket as UploadsBucket : null;
  } catch {
    return null;
  }
}

export function uploadFileKey(record: Pick<UploadRecord, "id" | "objectKey">) {
  if (record.objectKey && /^uploaded-programs\/files\/[\da-f-]{36}\/[\da-f-]{36}\.exe$/i.test(record.objectKey)) {
    return record.objectKey;
  }
  return `${R2_FILE_PREFIX}${record.id}/${record.id}.exe`;
}

export function uploadTransport() {
  return getUploadsBucket() ? "r2-multipart" as const : "direct" as const;
}

export function isUploadId(id: string) {
  return /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);
}

export function validateUploadMetadata(value: unknown, fallback: UploadMetadata): UploadMetadata | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const title = record.title === undefined ? fallback.title : record.title;
  const description = record.description === undefined ? fallback.description : record.description;
  const category = record.category === undefined ? fallback.category : record.category;
  if (
    typeof title !== "string" || typeof description !== "string" || typeof category !== "string" ||
    title.trim().length === 0 || title.trim().length > 120 || /[\\/\u0000-\u001f\u007f]/.test(title) ||
    description.length > 1000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(description) ||
    category.trim().length === 0 || category.trim().length > 80 || /[\\/\u0000-\u001f\u007f]/.test(category)
  ) return null;

  return { title: title.trim(), description: description.trim(), category: category.trim() };
}

function normalizeUploadRecord(value: unknown): UploadRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" || !isUploadId(record.id) ||
    typeof record.name !== "string" || record.name.length === 0 || record.name.length > 160 ||
    !record.name.toLowerCase().endsWith(".exe") || /[\\/\u0000-\u001f\u007f]/.test(record.name) ||
    !Number.isSafeInteger(record.size) || Number(record.size) <= 0 ||
    typeof record.sha256 !== "string" || !/^[\da-f]{64}$/i.test(record.sha256) ||
    typeof record.createdAt !== "string" || !Number.isFinite(Date.parse(record.createdAt))
  ) return null;

  const metadata = validateUploadMetadata(
    {
      title: record.title === undefined ? record.name.replace(/\.exe$/i, "") : record.title,
      description: record.description === undefined ? "" : record.description,
      category: record.category === undefined ? DEFAULT_UPLOAD_CATEGORY : record.category,
    },
    { title: "", description: "", category: DEFAULT_UPLOAD_CATEGORY },
  );
  const status = record.status === undefined ? "published" : record.status;
  if (!metadata || (status !== "published" && status !== "hidden")) return null;
  const objectKey = record.objectKey;
  if (objectKey !== undefined && (typeof objectKey !== "string" || !/^uploaded-programs\/files\/[\da-f-]{36}\/[\da-f-]{36}\.exe$/i.test(objectKey))) return null;

  return {
    id: record.id,
    name: record.name,
    ...metadata,
    status,
    size: Number(record.size),
    sha256: record.sha256,
    createdAt: record.createdAt,
    ...(typeof objectKey === "string" ? { objectKey } : {}),
  };
}

async function readUploadRecord(recordPath: string, expectedId: string) {
  try {
    const value: unknown = JSON.parse(await readFile(recordPath, "utf8"));
    const record = normalizeUploadRecord(value);
    return record?.id === expectedId ? record : null;
  } catch {
    return null;
  }
}

export async function listUploads() {
  const bucket = getUploadsBucket();
  if (bucket) {
    const records: UploadRecord[] = [];
    let cursor: string | undefined;
    do {
      const page = await bucket.list({ prefix: R2_RECORD_PREFIX, cursor, limit: 1000 });
      const pageRecords = await Promise.all(page.objects.map(async ({ key }) => {
        const object = await bucket.get(key);
        if (!object) return null;
        try {
          return normalizeUploadRecord(JSON.parse(await object.text()));
        } catch {
          return null;
        }
      }));
      records.push(...pageRecords.filter((record): record is UploadRecord => record !== null));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return records.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  }

  try {
    const entries = await readdir(uploadsDirectory, { withFileTypes: true });
    const records = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.json$/i.test(entry.name))
        .map((entry) => readUploadRecord(path.join(uploadsDirectory, entry.name), entry.name.slice(0, -5))),
    );
    return records
      .filter((record): record is UploadRecord => record !== null)
      .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function writeUploadRecord(record: UploadRecord) {
  const bucket = getUploadsBucket();
  if (bucket) {
    await bucket.put(`${R2_RECORD_PREFIX}${record.id}.json`, JSON.stringify(record), {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
    return;
  }

  await mkdir(uploadsDirectory, { recursive: true });
  const recordPath = path.join(uploadsDirectory, `${record.id}.json`);
  const temporaryPath = `${recordPath}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await writeFile(temporaryPath, JSON.stringify(record), { encoding: "utf8", flag: "wx" });
    await rename(temporaryPath, recordPath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

export async function deleteUpload(id: string) {
  if (!isUploadId(id)) return false;
  const record = await getUpload(id);
  if (!record) return false;

  const bucket = getUploadsBucket();
  if (bucket) {
    await bucket.delete([uploadFileKey(record), `${R2_RECORD_PREFIX}${id}.json`]);
    return true;
  }

  for (const extension of [".exe", ".json"]) {
    try {
      await unlink(path.join(uploadsDirectory, `${id}${extension}`));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return true;
}

export async function getUpload(id: string) {
  if (!isUploadId(id)) return null;
  const bucket = getUploadsBucket();
  if (bucket) {
    const object = await bucket.get(`${R2_RECORD_PREFIX}${id}.json`);
    if (!object) return null;
    try {
      const record = normalizeUploadRecord(JSON.parse(await object.text()));
      return record?.id === id ? record : null;
    } catch {
      return null;
    }
  }
  return readUploadRecord(path.join(uploadsDirectory, `${id}.json`), id);
}

export async function getStoredUploadFile(record: UploadRecord) {
  const bucket = getUploadsBucket();
  return bucket ? bucket.get(uploadFileKey(record)) : null;
}

export async function beginMultipartUpload(input: {
  filename: string;
  size: number;
  metadata: UploadMetadata;
  replaceId?: string;
}) {
  const bucket = getUploadsBucket();
  if (!bucket) throw new UploadStorageUnavailableError("Нигоҳдории R2 фаъол нест. Дар Cloudflare binding-и UPLOADS-ро ба bucket пайваст кунед.");
  if (!Number.isSafeInteger(input.size) || input.size < 2 || input.size > MAX_UPLOAD_SIZE) {
    throw new UploadFileValidationError("Андозаи файл бояд аз 2 байт то 4 ГБ бошад.");
  }

  const filename = input.filename.replace(/[\\/\u0000-\u001f\u007f]/g, "").trim().slice(0, 160);
  if (!filename.toLowerCase().endsWith(".exe")) throw new UploadFileValidationError("Танҳо файлҳои .exe қабул мешаванд.");
  if (input.replaceId && !await getUpload(input.replaceId)) throw new UploadFileValidationError("Файли ивазшаванда ёфт нашуд.");

  const id = input.replaceId ?? randomUUID();
  const sessionId = randomUUID();
  const objectKey = `${R2_FILE_PREFIX}${id}/${randomUUID()}.exe`;
  const multipart = await bucket.createMultipartUpload(objectKey, {
    httpMetadata: { contentType: "application/octet-stream" },
  });
  const session: UploadSession = {
    id,
    uploadId: multipart.uploadId,
    objectKey,
    filename,
    expectedSize: input.size,
    metadata: input.metadata,
    replacement: Boolean(input.replaceId),
    parts: [],
  };

  try {
    await bucket.put(`${R2_SESSION_PREFIX}${sessionId}.json`, JSON.stringify(session), {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
  } catch (error) {
    await multipart.abort().catch(() => undefined);
    throw error;
  }
  return { sessionId, id, chunkSize: UPLOAD_PART_SIZE };
}

async function getUploadSession(bucket: UploadsBucket, sessionId: string) {
  if (!isUploadId(sessionId)) return null;
  const object = await bucket.get(`${R2_SESSION_PREFIX}${sessionId}.json`);
  if (!object) return null;
  try {
    const value: unknown = JSON.parse(await object.text());
    if (typeof value !== "object" || value === null) return null;
    const session = value as UploadSession;
    if (
      !isUploadId(session.id) || typeof session.uploadId !== "string" ||
      !/^uploaded-programs\/files\/[\da-f-]{36}\/[\da-f-]{36}\.exe$/i.test(session.objectKey) ||
      !Number.isSafeInteger(session.expectedSize) || !Array.isArray(session.parts)
    ) return null;
    return session;
  } catch {
    return null;
  }
}

export async function storeMultipartUploadPart(sessionId: string, partNumber: number, data: Uint8Array) {
  const bucket = getUploadsBucket();
  if (!bucket) throw new UploadStorageUnavailableError("Нигоҳдории R2 танзим нашудааст.");
  const session = await getUploadSession(bucket, sessionId);
  if (!session) throw new UploadFileValidationError("Сессияи боркунӣ ёфт нашуд; боркуниро аз нав оғоз кунед.");

  const totalParts = Math.ceil(session.expectedSize / UPLOAD_PART_SIZE);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > session.parts.length + 1 || partNumber > totalParts) {
    throw new UploadFileValidationError("Қисми файл нодуруст аст ё қисми пешина ҳанӯз сабт нашудааст.");
  }
  const expectedPartSize = Math.min(UPLOAD_PART_SIZE, session.expectedSize - (partNumber - 1) * UPLOAD_PART_SIZE);
  if (data.byteLength !== expectedPartSize) throw new UploadFileValidationError("Андозаи қисми фиристодашуда нодуруст аст.");
  if (partNumber === 1 && (data[0] !== 0x4d || data[1] !== 0x5a)) {
    throw new UploadFileValidationError("Сарлавҳаи файл ба формати маъмули EXE мувофиқат намекунад.");
  }

  const multipart = bucket.resumeMultipartUpload(session.objectKey, session.uploadId);
  const part = await multipart.uploadPart(partNumber, data);
  const savedPart = { partNumber: part.partNumber, etag: part.etag, size: data.byteLength };
  if (partNumber <= session.parts.length) session.parts[partNumber - 1] = savedPart;
  else session.parts.push(savedPart);
  await bucket.put(`${R2_SESSION_PREFIX}${sessionId}.json`, JSON.stringify(session), {
    httpMetadata: { contentType: "application/json; charset=utf-8" },
  });
  return { partNumber: part.partNumber, size: data.byteLength };
}

export async function completeMultipartUpload(sessionId: string) {
  const bucket = getUploadsBucket();
  if (!bucket) throw new UploadStorageUnavailableError("Нигоҳдории R2 танзим нашудааст.");
  const session = await getUploadSession(bucket, sessionId);
  if (!session) throw new UploadFileValidationError("Сессияи боркунӣ ёфт нашуд; боркуниро аз нав оғоз кунед.");
  const totalParts = Math.ceil(session.expectedSize / UPLOAD_PART_SIZE);
  if (session.parts.length !== totalParts || session.parts.reduce((sum, part) => sum + part.size, 0) !== session.expectedSize) {
    throw new UploadFileValidationError("Ҳамаи қисмҳои файл ҳанӯз ба сервер нарасидаанд.");
  }

  const multipart = bucket.resumeMultipartUpload(session.objectKey, session.uploadId);
  await multipart.complete(session.parts.map(({ partNumber, etag }) => ({ partNumber, etag })));
  const storedObject = await bucket.get(session.objectKey);
  if (!storedObject?.body || storedObject.size !== session.expectedSize) {
    await bucket.delete(session.objectKey);
    throw new UploadFileValidationError("Андозаи файли сабтшуда ба андозаи аслӣ мувофиқат намекунад.");
  }

  const hash = createHash("sha256");
  const reader = storedObject.body.getReader();
  let actualSize = 0;
  let signature0 = -1;
  let signature1 = -1;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const previousSize = actualSize;
      actualSize += value.byteLength;
      if (previousSize === 0) signature0 = value[0] ?? -1;
      if (previousSize === 0 && value.byteLength > 1) signature1 = value[1];
      else if (previousSize === 1) signature1 = value[0] ?? -1;
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (actualSize !== session.expectedSize || signature0 !== 0x4d || signature1 !== 0x5a) {
    await bucket.delete(session.objectKey);
    throw new UploadFileValidationError("Файли боршуда санҷиши андоза ё формати EXE-ро нагузашт.");
  }

  const current = session.replacement ? await getUpload(session.id) : null;
  if (session.replacement && !current) {
    await bucket.delete(session.objectKey);
    throw new UploadFileValidationError("Файли ивазшаванда дигар вуҷуд надорад.");
  }
  const record: UploadRecord = {
    id: session.id,
    name: session.filename,
    ...session.metadata,
    status: current?.status ?? "published",
    size: actualSize,
    sha256: hash.digest("hex"),
    createdAt: current?.createdAt ?? new Date().toISOString(),
    objectKey: session.objectKey,
  };

  try {
    await writeUploadRecord(record);
  } catch (error) {
    await bucket.delete(session.objectKey).catch(() => undefined);
    throw error;
  }
  if (current?.objectKey && current.objectKey !== session.objectKey) {
    await bucket.delete(current.objectKey).catch((error) => console.error("Failed to remove replaced EXE object.", error));
  }
  await bucket.delete(`${R2_SESSION_PREFIX}${sessionId}.json`);
  return record;
}

export async function cancelMultipartUpload(sessionId: string) {
  const bucket = getUploadsBucket();
  if (!bucket) return;
  const session = await getUploadSession(bucket, sessionId);
  if (!session) return;
  await bucket.resumeMultipartUpload(session.objectKey, session.uploadId).abort();
  await bucket.delete(`${R2_SESSION_PREFIX}${sessionId}.json`);
}
