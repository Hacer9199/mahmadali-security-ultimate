import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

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

function authorize(request: Request) {
  const expected = process.env.UPLOAD_ADMIN_TOKEN;
  if (!expected || expected.length < 32) {
    return Response.json(
      { error: "Калиди сервер танзим нашудааст. UPLOAD_ADMIN_TOKEN бояд ҳадди ақал 32 аломат дошта бошад." },
      { status: 503 },
    );
  }

  const authorization = request.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    return Response.json({ error: "Калиди админ нодуруст аст." }, { status: 401 });
  }
  return null;
}

export async function GET(request: Request) {
  const authError = authorize(request);
  if (authError) return authError;

  try {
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
  const authError = authorize(request);
  if (authError) return authError;

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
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
