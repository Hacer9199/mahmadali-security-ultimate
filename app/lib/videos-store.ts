import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getCloudflareStorage, putCloudflareStream } from "./cloudflare-storage";

export type VideoStatus = "published" | "hidden";

export type VideoAsset = {
  id: string;
  name: string;
  extension: string;
  mimeType: string;
  size: number;
};

export type StoredVideo = {
  id: string;
  title: string;
  description: string;
  status: VideoStatus;
  file: VideoAsset;
  thumbnail?: VideoAsset;
  createdAt: string;
  updatedAt: string;
};

export type VideoInput = Pick<StoredVideo, "title" | "description" | "status" | "file" | "thumbnail">;

export const MAX_VIDEO_SIZE = 1024 * 1024 * 1024;
export const MAX_THUMBNAIL_SIZE = 8 * 1024 * 1024;

const videosFile = path.join(process.cwd(), "data", "videos.json");
const mediaDirectory = path.join(process.cwd(), "data", "video-media");
let mutationQueue: Promise<void> = Promise.resolve();

export class VideoTooLargeError extends Error {}
export class InvalidVideoError extends Error {}
export class InvalidThumbnailError extends Error {}
export class VideoContentLengthRequiredError extends Error {}

function safeFilename(filename: string, fallback: string) {
  return filename.replace(/[\\/\u0000-\u001f\u007f]/g, "").trim().slice(0, 160) || fallback;
}

function fileType(filename: string) {
  const extension = filename.match(/\.([a-z\d]{1,8})$/i)?.[1].toLowerCase();
  if (extension === "mp4") return { extension, mimeType: "video/mp4" };
  if (extension === "webm") return { extension, mimeType: "video/webm" };
  return null;
}

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { extension: "png", mimeType: "image/png" };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: "jpg", mimeType: "image/jpeg" };
  }
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return { extension: "webp", mimeType: "image/webp" };
  }
  return null;
}

async function writeVideos(videos: StoredVideo[]) {
  await mkdir(path.dirname(videosFile), { recursive: true });
  const temporaryFile = `${videosFile}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryFile, JSON.stringify(videos, null, 2), { encoding: "utf8", flag: "wx" });
    await rename(temporaryFile, videosFile);
  } catch (error) {
    await unlink(temporaryFile).catch(() => undefined);
    throw error;
  }
}

async function mutateVideos<T>(change: (videos: StoredVideo[]) => { videos: StoredVideo[]; result: T }) {
  const operation = mutationQueue.then(async () => {
    const currentVideos = await listVideos();
    const { videos, result } = change(currentVideos);
    await writeVideos(videos);
    return result;
  });
  mutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export async function listVideos() {
  const storage = await getCloudflareStorage();
  if (storage) {
    const { results } = await storage.db.prepare(
      "SELECT id, title, description, status, file_json, thumbnail_json, created_at, updated_at FROM videos ORDER BY created_at DESC",
    ).all<{
      id: string;
      title: string;
      description: string;
      status: VideoStatus;
      file_json: string;
      thumbnail_json: string | null;
      created_at: string;
      updated_at: string;
    }>();
    return results.map((video) => ({
      id: video.id,
      title: video.title,
      description: video.description,
      status: video.status,
      file: JSON.parse(video.file_json) as VideoAsset,
      thumbnail: video.thumbnail_json ? JSON.parse(video.thumbnail_json) as VideoAsset : undefined,
      createdAt: video.created_at,
      updatedAt: video.updated_at,
    }));
  }

  try {
    const value: unknown = JSON.parse(await readFile(videosFile, "utf8"));
    if (!Array.isArray(value)) throw new Error("Stored videos have an invalid format.");
    return (value as StoredVideo[]).sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function findVideo(id: string) {
  return (await listVideos()).find((video) => video.id === id) ?? null;
}

export async function createVideo(input: VideoInput) {
  const now = new Date().toISOString();
  const video: StoredVideo = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
  const storage = await getCloudflareStorage();
  if (storage) {
    await storage.db.prepare(
      "INSERT INTO videos (id, title, description, status, file_json, thumbnail_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(video.id, video.title, video.description, video.status, JSON.stringify(video.file), video.thumbnail ? JSON.stringify(video.thumbnail) : null, video.createdAt, video.updatedAt).run();
    return video;
  }
  return mutateVideos((videos) => ({ videos: [video, ...videos], result: video }));
}

export async function updateVideo(id: string, input: Partial<VideoInput>) {
  const storage = await getCloudflareStorage();
  if (storage) {
    const existing = await findVideo(id);
    if (!existing) return null;
    const updated: StoredVideo = { ...existing, ...input, updatedAt: new Date().toISOString() };
    await storage.db.prepare(
      "UPDATE videos SET title = ?, description = ?, status = ?, file_json = ?, thumbnail_json = ?, updated_at = ? WHERE id = ?",
    ).bind(updated.title, updated.description, updated.status, JSON.stringify(updated.file), updated.thumbnail ? JSON.stringify(updated.thumbnail) : null, updated.updatedAt, id).run();
    return updated;
  }

  return mutateVideos((videos) => {
    const index = videos.findIndex((video) => video.id === id);
    if (index < 0) return { videos, result: null };

    const updated: StoredVideo = { ...videos[index], ...input, updatedAt: new Date().toISOString() };
    const nextVideos = [...videos];
    nextVideos[index] = updated;
    return { videos: nextVideos, result: updated };
  });
}

export async function deleteVideo(id: string) {
  const storage = await getCloudflareStorage();
  if (storage) {
    const existing = await findVideo(id);
    if (!existing) return null;
    await storage.db.prepare("DELETE FROM videos WHERE id = ?").bind(id).run();
    return existing;
  }

  return mutateVideos((videos) => {
    const removed = videos.find((video) => video.id === id) ?? null;
    return { videos: videos.filter((video) => video.id !== id), result: removed };
  });
}

export async function storeVideoFile(body: ReadableStream<Uint8Array> | null, filename: string, expectedSize?: number): Promise<VideoAsset> {
  const detectedType = fileType(filename);
  if (!detectedType) throw new InvalidVideoError("Танҳо видеоҳои MP4 ё WebM қабул мешаванд.");
  if (!body) throw new InvalidVideoError("Файли видео интихоб нашудааст.");

  const id = randomUUID();
  const storage = await getCloudflareStorage();
  if (storage) {
    if (expectedSize === undefined || !Number.isSafeInteger(expectedSize) || expectedSize < 0) {
      throw new VideoContentLengthRequiredError();
    }
    const reader = body.getReader();
    const prefix: Uint8Array[] = [];
    const signature = new Uint8Array(16);
    let signatureLength = 0;
    let size = 0;
    let oversized = false;
    const key = `video-media/${id}.${detectedType.extension}`;

    try {
      while (signatureLength < signature.length) {
        const { done, value } = await reader.read();
        if (done) break;
        prefix.push(value);
        size += value.byteLength;
        const copyLength = Math.min(signature.length - signatureLength, value.byteLength);
        signature.set(value.subarray(0, copyLength), signatureLength);
        signatureLength += copyLength;
        if (size > MAX_VIDEO_SIZE) throw new VideoTooLargeError();
      }

      const isMp4 = detectedType.extension === "mp4" && signatureLength >= 12
        && new TextDecoder().decode(signature.subarray(4, 8)) === "ftyp";
      const isWebm = detectedType.extension === "webm" && signatureLength >= 4
        && signature[0] === 0x1a && signature[1] === 0x45 && signature[2] === 0xdf && signature[3] === 0xa3;
      if (!isMp4 && !isWebm) {
        throw new InvalidVideoError("Сарлавҳаи файл ба формати видеоии MP4 ё WebM мувофиқат намекунад.");
      }

      const uploadBody = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of prefix) controller.enqueue(chunk);
        },
        async pull(controller) {
          try {
            const { done, value } = await reader.read();
            if (done) {
              controller.close();
              return;
            }
            if (size + value.byteLength > MAX_VIDEO_SIZE) {
              oversized = true;
              controller.error(new VideoTooLargeError());
              return;
            }
            size += value.byteLength;
            controller.enqueue(value);
          } catch (error) {
            controller.error(error);
          }
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });

      await putCloudflareStream(storage.media, key, uploadBody, expectedSize, detectedType.mimeType);
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      await storage.media.delete(key).catch(() => undefined);
      if (oversized) throw new VideoTooLargeError();
      throw error;
    }

    return {
      id,
      name: safeFilename(filename, `video.${detectedType.extension}`),
      extension: detectedType.extension,
      mimeType: detectedType.mimeType,
      size,
    };
  }

  const temporaryPath = path.join(mediaDirectory, `.${id}.uploading`);
  const finalPath = path.join(mediaDirectory, `${id}.${detectedType.extension}`);
  const signature = Buffer.alloc(16);
  let signatureLength = 0;
  let size = 0;
  const validate = new Transform({
    transform(chunk: Buffer | Uint8Array, _encoding, callback) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_VIDEO_SIZE) {
        callback(new VideoTooLargeError());
        return;
      }
      const signatureBytes = Math.min(signature.length - signatureLength, bytes.length);
      if (signatureBytes > 0) {
        bytes.copy(signature, signatureLength, 0, signatureBytes);
        signatureLength += signatureBytes;
      }
      callback(null, bytes);
    },
    flush(callback) {
      const isMp4 = detectedType.extension === "mp4"
        && signatureLength >= 12
        && signature.subarray(4, 8).toString("ascii") === "ftyp";
      const isWebm = detectedType.extension === "webm"
        && signatureLength >= 4
        && signature.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
      if (!isMp4 && !isWebm) {
        callback(new InvalidVideoError("Сарлавҳаи файл ба формати видеоии MP4 ё WebM мувофиқат намекунад."));
        return;
      }
      callback();
    },
  });

  try {
    await mkdir(mediaDirectory, { recursive: true });
    await pipeline(
      Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>),
      validate,
      createWriteStream(temporaryPath, { flags: "wx" }),
    );
    await rename(temporaryPath, finalPath);
    return {
      id,
      name: safeFilename(filename, `video.${detectedType.extension}`),
      extension: detectedType.extension,
      mimeType: detectedType.mimeType,
      size,
    };
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    await unlink(finalPath).catch(() => undefined);
    throw error;
  }
}

export async function storeThumbnail(body: ReadableStream<Uint8Array> | null, filename: string): Promise<VideoAsset> {
  if (!body) throw new InvalidThumbnailError("Thumbnail интихоб нашудааст.");
  const chunks: Buffer[] = [];
  let size = 0;
  const stream = Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>);
  for await (const value of stream) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
    size += chunk.length;
    if (size > MAX_THUMBNAIL_SIZE) throw new VideoTooLargeError();
    chunks.push(chunk);
  }

  const bytes = Buffer.concat(chunks);
  const detectedType = imageType(bytes);
  if (!detectedType) throw new InvalidThumbnailError("Thumbnail бояд PNG, JPEG ё WebP-и дуруст бошад.");
  const id = randomUUID();
  const storage = await getCloudflareStorage();
  if (storage) {
    await storage.media.put(`video-media/${id}.${detectedType.extension}`, bytes, {
      httpMetadata: { contentType: detectedType.mimeType },
    });
    return {
      id,
      name: safeFilename(filename, `thumbnail.${detectedType.extension}`),
      extension: detectedType.extension,
      mimeType: detectedType.mimeType,
      size,
    };
  }
  await mkdir(mediaDirectory, { recursive: true });
  await writeFile(path.join(mediaDirectory, `${id}.${detectedType.extension}`), bytes, { flag: "wx" });
  return {
    id,
    name: safeFilename(filename, `thumbnail.${detectedType.extension}`),
    extension: detectedType.extension,
    mimeType: detectedType.mimeType,
    size,
  };
}

export async function mediaPath(asset: VideoAsset) {
  if (!/^[\da-f-]{36}$/i.test(asset.id) || !/^(mp4|webm|png|jpg|webp)$/.test(asset.extension)) {
    throw new Error("Stored video media reference is invalid.");
  }
  const filePath = path.join(mediaDirectory, `${asset.id}.${asset.extension}`);
  const details = await stat(filePath);
  return { filePath, size: details.size };
}

export async function videoMediaSize(asset: VideoAsset) {
  if (!/^[\da-f-]{36}$/i.test(asset.id) || !/^(mp4|webm|png|jpg|webp)$/.test(asset.extension)) {
    throw new Error("Stored video media reference is invalid.");
  }
  const storage = await getCloudflareStorage();
  if (storage) {
    const object = await storage.media.head(`video-media/${asset.id}.${asset.extension}`);
    if (!object) throw new Error("Stored video media object was not found.");
    return object.size;
  }
  return (await stat(path.join(mediaDirectory, `${asset.id}.${asset.extension}`))).size;
}

export async function videoMediaStream(asset: VideoAsset, start: number, end: number) {
  const storage = await getCloudflareStorage();
  const key = `video-media/${asset.id}.${asset.extension}`;
  if (storage) {
    const object = await storage.media.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!object) throw new Error("Stored video media object was not found.");
    return object.body;
  }
  const { filePath } = await mediaPath(asset);
  return Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ filePath, { start, end })) as ReadableStream<Uint8Array>;
}

export async function readVideoMedia(asset: VideoAsset) {
  const storage = await getCloudflareStorage();
  if (storage) {
    const object = await storage.media.get(`video-media/${asset.id}.${asset.extension}`);
    if (!object) throw new Error("Stored video media object was not found.");
    return new Uint8Array(await object.arrayBuffer());
  }
  const { filePath } = await mediaPath(asset);
  return readFile(/*turbopackIgnore: true*/ filePath);
}

export async function removeVideoAssets(assets: Array<VideoAsset | undefined>) {
  const storage = await getCloudflareStorage();
  await Promise.all(
    assets.filter((asset): asset is VideoAsset => asset !== undefined).map(async (asset) => {
      if (!/^[\da-f-]{36}$/i.test(asset.id) || !/^(mp4|webm|png|jpg|webp)$/.test(asset.extension)) return;
      if (storage) {
        await storage.media.delete(`video-media/${asset.id}.${asset.extension}`);
        return;
      }
      await unlink(path.join(mediaDirectory, `${asset.id}.${asset.extension}`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }),
  );
}
