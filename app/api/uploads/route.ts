import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../lib/admin-auth";
import { getCloudflareStorage, putCloudflareStream } from "../../lib/cloudflare-storage";

const MAX_FILE_SIZE = 4 * 1024 * 1024 * 1024;
const uploadsDirectory = path.join(process.cwd(), "data", "uploads");

class UploadTooLargeError extends Error {}

type UploadRecord = {
  id: string;
  name: string;
  size: number;
  sha256: string;
  createdAt: string;
};

async function authorize(request: Request) {
  if (!isAdminConfigured()) {
    return Response.json(
      { error: "Калиди сервер танзим нашудааст. UPLOAD_ADMIN_TOKEN бояд ҳадди ақал 32 аломат дошта бошад." },
      { status: 503 },
    );
  }
  if (!(await isAdminRequest(request))) return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
  return null;
}

export async function GET(request: Request) {
  const authError = await authorize(request);
  if (authError) return authError;

  try {
    const storage = await getCloudflareStorage();
    if (storage) {
      const { results } = await storage.db.prepare(
        "SELECT id, name, size, sha256, created_at FROM uploads ORDER BY created_at DESC",
      ).all<{ id: string; name: string; size: number; sha256: string | null; created_at: string }>();
      const files: UploadRecord[] = results.map((record) => ({
        id: record.id,
        name: record.name,
        size: record.size,
        sha256: record.sha256 ?? "",
        createdAt: record.created_at,
      }));
      return Response.json({ files }, { headers: { "Cache-Control": "no-store" } });
    }

    const entries = await readdir(uploadsDirectory, { withFileTypes: true });
    const records = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && /^[\da-f-]{36}\.json$/i.test(entry.name))
        .map(async (entry) => {
          try {
            return JSON.parse(await readFile(path.join(uploadsDirectory, entry.name), "utf8")) as UploadRecord;
          } catch {
            return null;
          }
        }),
    );
    const files = records
      .filter((record): record is UploadRecord => record !== null)
      .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
    return Response.json({ files }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return Response.json({ files: [] }, { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json({ error: "Рӯйхати файлҳоро хондан нашуд." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const authError = await authorize(request);
  if (authError) return authError;
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }

  const contentLengthHeader = request.headers.get("content-length");
  let contentLength: number | null = null;
  if (contentLengthHeader !== null) {
    contentLength = Number(contentLengthHeader);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
      return Response.json({ error: "Андозаи дархост нодуруст аст." }, { status: 400 });
    }
    if (contentLength > MAX_FILE_SIZE) {
      return Response.json({ error: "Андозаи файл набояд аз 4 ГБ зиёд бошад." }, { status: 413 });
    }
  }
  if (!request.body) {
    return Response.json({ error: "Файли EXE интихоб нашудааст." }, { status: 400 });
  }

  const filename = new URL(request.url).searchParams.get("filename") ?? "";
  if (!filename.toLowerCase().endsWith(".exe")) {
    return Response.json({ error: "Танҳо файлҳои .exe қабул мешаванд." }, { status: 415 });
  }

  const id = randomUUID();
  const safeName = filename.replace(/[\\/\u0000-\u001f]/g, "").slice(0, 160) || "program.exe";
  const storage = await getCloudflareStorage();
  if (storage) {
    if (contentLength === null) {
      return Response.json({ error: "Дархост бояд Content-Length дошта бошад." }, { status: 411 });
    }

    const hash = createHash("sha256");
    const signature = new Uint8Array(2);
    const reader = request.body!.getReader();
    const prefix: Uint8Array[] = [];
    let signatureLength = 0;
    let size = 0;
    while (signatureLength < signature.length) {
      const { done, value } = await reader.read();
      if (done) break;
      prefix.push(value);
      size += value.byteLength;
      const copyLength = Math.min(signature.length - signatureLength, value.byteLength);
      signature.set(value.subarray(0, copyLength), signatureLength);
      signatureLength += copyLength;
      if (size > MAX_FILE_SIZE) {
        await reader.cancel().catch(() => undefined);
        return Response.json({ error: "Андозаи файл набояд аз 4 ГБ зиёд бошад." }, { status: 413 });
      }
    }
    if (signatureLength < 2 || signature[0] !== 0x4d || signature[1] !== 0x5a) {
      await reader.cancel().catch(() => undefined);
      return Response.json({ error: "Сарлавҳаи файл ба формати маъмули EXE мувофиқат намекунад." }, { status: 415 });
    }
    for (const chunk of prefix) hash.update(chunk);

    let oversized = false;
    const validatedBody = new ReadableStream<Uint8Array>({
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
          if (size + value.byteLength > MAX_FILE_SIZE) {
            oversized = true;
            controller.error(new UploadTooLargeError());
            return;
          }
          size += value.byteLength;
          hash.update(value);
          controller.enqueue(value);
        } catch (error) {
          controller.error(error);
        }
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    const objectKey = `uploads/${id}.exe`;
    try {
      await putCloudflareStream(storage.media, objectKey, validatedBody, contentLength, "application/vnd.microsoft.portable-executable");
      const record: UploadRecord = {
        id,
        name: safeName,
        size,
        sha256: hash.digest("hex"),
        createdAt: new Date().toISOString(),
      };
      await storage.db.prepare(
        "INSERT INTO uploads (id, name, size, sha256, created_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(record.id, record.name, record.size, record.sha256, record.createdAt).run();
      return Response.json({ file: record }, { status: 201, headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      await storage.media.delete(objectKey).catch(() => undefined);
      if (oversized || error instanceof UploadTooLargeError) {
        return Response.json({ error: "Андозаи файл набояд аз 4 ГБ зиёд бошад." }, { status: 413 });
      }
      console.error("Could not store an EXE in Cloudflare R2.", error);
      return Response.json({ error: "Файлро дар нигоҳдории Cloudflare сабт кардан нашуд." }, { status: 500 });
    }
  }
  const binaryPath = path.join(uploadsDirectory, `${id}.exe`);
  const recordPath = path.join(uploadsDirectory, `${id}.json`);
  const hash = createHash("sha256");
  const signature = Buffer.alloc(2);
  let signatureLength = 0;
  let size = 0;
  const validateAndHash = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > MAX_FILE_SIZE) {
        callback(new UploadTooLargeError());
        return;
      }

      hash.update(chunk);
      const signatureBytes = Math.min(signature.length - signatureLength, chunk.length);
      if (signatureBytes > 0) {
        chunk.copy(signature, signatureLength, 0, signatureBytes);
        signatureLength += signatureBytes;
      }
      callback(null, chunk);
    },
  });

  try {
    await mkdir(uploadsDirectory, { recursive: true });
    await pipeline(
      Readable.fromWeb(request.body as import("node:stream/web").ReadableStream<Uint8Array>),
      validateAndHash,
      createWriteStream(binaryPath, { flags: "wx" }),
    );
    if (size < 2 || signature[0] !== 0x4d || signature[1] !== 0x5a) {
      await unlink(binaryPath).catch(() => undefined);
      return Response.json({ error: "Сарлавҳаи файл ба формати маъмули EXE мувофиқат намекунад." }, { status: 415 });
    }

    const record: UploadRecord = {
      id,
      name: safeName,
      size,
      sha256: hash.digest("hex"),
      createdAt: new Date().toISOString(),
    };
    await writeFile(recordPath, JSON.stringify(record), { flag: "wx" });
    return Response.json({ file: record }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await unlink(binaryPath).catch(() => undefined);
    await unlink(recordPath).catch(() => undefined);
    if (error instanceof UploadTooLargeError) {
      return Response.json({ error: "Андозаи файл набояд аз 4 ГБ зиёд бошад." }, { status: 413 });
    }
    return Response.json({ error: "Файлро дар нигоҳдории сервер сабт кардан нашуд." }, { status: 500 });
  }
}
