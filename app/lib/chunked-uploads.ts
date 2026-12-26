import { randomUUID } from "node:crypto";
import { getCloudflareStorage } from "./cloudflare-storage";
import {
  createVideo,
  findVideo,
  removeVideoAssets,
  updateVideo,
  type StoredVideo,
  type VideoAsset,
  type VideoStatus,
} from "./videos-store";

export const UPLOAD_PART_SIZE = 8 * 1024 * 1024;
export const MAX_EXE_SIZE = 4 * 1024 * 1024 * 1024;

export type ChunkUploadKind = "exe" | "video";
export type ChunkUploadMetadata = {
  title?: string;
  description?: string;
  status?: VideoStatus;
  replaceVideoId?: string;
  extension?: "mp4" | "webm";
  mimeType?: "video/mp4" | "video/webm";
};

type UploadSession = {
  id: string;
  kind: ChunkUploadKind;
  object_key: string;
  multipart_upload_id: string;
  expected_size: number;
  filename: string;
  metadata_json: string;
  created_at: string;
};

function safeFilename(filename: string, fallback: string) {
  return filename.replace(/[\\/\u0000-\u001f\u007f]/g, "").trim().slice(0, 160) || fallback;
}

export async function beginChunkUpload(input: {
  kind: ChunkUploadKind;
  filename: string;
  size: number;
  metadata: ChunkUploadMetadata;
}) {
  const storage = await getCloudflareStorage();
  if (!storage) throw new Error("Қисм-қисм боркунӣ танҳо дар Cloudflare фаъол аст.");

  const id = randomUUID();
  const filename = safeFilename(input.filename, input.kind === "exe" ? "program.exe" : "video");
  const extension = input.kind === "exe" ? "exe" : input.metadata.extension;
  if (!extension) throw new Error("Формати видео нодуруст аст.");
  const objectKey = input.kind === "exe"
    ? `uploads/${id}.exe`
    : `video-media/${id}.${extension}`;
  const contentType = input.kind === "exe" ? "application/vnd.microsoft.portable-executable" : input.metadata.mimeType;
  const upload = await storage.media.createMultipartUpload(objectKey, {
    httpMetadata: contentType ? { contentType } : undefined,
  });
  const createdAt = new Date().toISOString();

  try {
    await storage.db.prepare(
      "INSERT INTO upload_sessions (id, kind, object_key, multipart_upload_id, expected_size, filename, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, input.kind, objectKey, upload.uploadId, input.size, filename, JSON.stringify(input.metadata), createdAt).run();
  } catch (error) {
    await upload.abort().catch(() => undefined);
    throw error;
  }

  return { id, partSize: UPLOAD_PART_SIZE, parts: Math.ceil(input.size / UPLOAD_PART_SIZE) };
}

async function findSession(id: string) {
  const storage = await getCloudflareStorage();
  if (!storage) throw new Error("Cloudflare storage is not configured.");
  const session = await storage.db.prepare(
    "SELECT id, kind, object_key, multipart_upload_id, expected_size, filename, metadata_json, created_at FROM upload_sessions WHERE id = ?",
  ).bind(id).first<UploadSession>();
  return session ? { storage, session } : null;
}

export async function uploadChunk(id: string, partNumber: number, body: ReadableStream<Uint8Array> | null, contentLength: number) {
  const entry = await findSession(id);
  if (!entry || !body) throw new Error("Боркунии муваққатӣ ё қисми файл ёфт нашуд.");
  const { storage, session } = entry;
  const totalParts = Math.ceil(session.expected_size / UPLOAD_PART_SIZE);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > totalParts) throw new Error("Рақами қисми файл нодуруст аст.");
  const expectedPartSize = Math.min(UPLOAD_PART_SIZE, session.expected_size - (partNumber - 1) * UPLOAD_PART_SIZE);
  if (contentLength !== expectedPartSize) throw new Error("Андозаи қисми фиристодашуда мувофиқат намекунад.");

  const bytes = new Uint8Array(await new Response(body).arrayBuffer());
  if (bytes.byteLength !== expectedPartSize) throw new Error("Андозаи қисми файл нодуруст аст.");
  if (partNumber === 1) {
    const metadata = JSON.parse(session.metadata_json) as ChunkUploadMetadata;
    const validExe = session.kind === "exe" && bytes[0] === 0x4d && bytes[1] === 0x5a;
    const validMp4 = session.kind === "video" && metadata.extension === "mp4"
      && bytes.length >= 12 && new TextDecoder().decode(bytes.subarray(4, 8)) === "ftyp";
    const validWebm = session.kind === "video" && metadata.extension === "webm"
      && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    if (!validExe && !validMp4 && !validWebm) throw new Error("Сарлавҳаи файл ба формати интихобшуда мувофиқат намекунад.");
  }

  const multipart = storage.media.resumeMultipartUpload(session.object_key, session.multipart_upload_id);
  const part = await multipart.uploadPart(partNumber, bytes);
  return { partNumber, etag: part.etag };
}

export async function completeChunkUpload(id: string, parts: Array<{ partNumber: number; etag: string }>) {
  const entry = await findSession(id);
  if (!entry) throw new Error("Боркунии муваққатӣ ёфт нашуд ё аллакай анҷом ёфтааст.");
  const { storage, session } = entry;
  const totalParts = Math.ceil(session.expected_size / UPLOAD_PART_SIZE);
  if (!Array.isArray(parts) || parts.length !== totalParts || parts.some((part, index) =>
    part.partNumber !== index + 1 || typeof part.etag !== "string" || part.etag.length > 200,
  )) {
    throw new Error("Рӯйхати қисмҳои боршуда нопурра ё нодуруст аст.");
  }

  const multipart = storage.media.resumeMultipartUpload(session.object_key, session.multipart_upload_id);
  const object = await multipart.complete(parts);
  if (object.size !== session.expected_size) {
    await storage.media.delete(session.object_key);
    await storage.db.prepare("DELETE FROM upload_sessions WHERE id = ?").bind(id).run();
    throw new Error("Андозаи файли сабтшуда ба андозаи аслӣ мувофиқат намекунад.");
  }

  const metadata = JSON.parse(session.metadata_json) as ChunkUploadMetadata;
  try {
    if (session.kind === "exe") {
      const file = {
        id: session.id,
        name: session.filename,
        size: session.expected_size,
        createdAt: new Date().toISOString(),
        sha256: "",
      };
      await storage.db.prepare(
        "INSERT INTO uploads (id, name, size, sha256, created_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(file.id, file.name, file.size, null, file.createdAt).run();
      await storage.db.prepare("DELETE FROM upload_sessions WHERE id = ?").bind(id).run();
      return { file };
    }

    const asset: VideoAsset = {
      id: session.id,
      name: session.filename,
      extension: metadata.extension!,
      mimeType: metadata.mimeType!,
      size: session.expected_size,
    };
    let video: StoredVideo | null;
    if (metadata.replaceVideoId) {
      const existing = await findVideo(metadata.replaceVideoId);
      if (!existing) throw new Error("Видеои таҳриршаванда ёфт нашуд.");
      video = await updateVideo(existing.id, { file: asset });
      if (video) await removeVideoAssets([existing.file]);
    } else {
      video = await createVideo({
        title: metadata.title!,
        description: metadata.description ?? "",
        status: metadata.status!,
        file: asset,
      });
    }
    if (!video) throw new Error("Маълумоти видео дар D1 сабт нашуд.");
    await storage.db.prepare("DELETE FROM upload_sessions WHERE id = ?").bind(id).run();
    return { video };
  } catch (error) {
    await storage.media.delete(session.object_key).catch(() => undefined);
    throw error;
  }
}

export async function cancelChunkUpload(id: string) {
  const entry = await findSession(id);
  if (!entry) return false;
  const { storage, session } = entry;
  await storage.media.resumeMultipartUpload(session.object_key, session.multipart_upload_id).abort();
  await storage.db.prepare("DELETE FROM upload_sessions WHERE id = ?").bind(id).run();
  return true;
}
