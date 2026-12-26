/// <reference types="@cloudflare/workers-types" />

import { getCloudflareContext } from "@opennextjs/cloudflare";

declare global {
  interface CloudflareEnv {
    APP_DB?: D1Database;
    APP_MEDIA?: R2Bucket;
    CLOUDFLARE_WORKER?: string;
  }
}

export async function getCloudflareStorage() {
  let env: CloudflareEnv;
  try {
    ({ env } = await getCloudflareContext({ async: true }));
  } catch {
    return null;
  }

  if (env.CLOUDFLARE_WORKER !== "true") return null;
  if (!env.APP_DB || !env.APP_MEDIA) {
    throw new Error("Cloudflare bindings APP_DB and APP_MEDIA must be configured.");
  }

  return { db: env.APP_DB, media: env.APP_MEDIA };
}

export async function putCloudflareStream(
  media: R2Bucket,
  key: string,
  body: ReadableStream<Uint8Array>,
  size: number,
  contentType: string,
) {
  const fixedLength = new FixedLengthStream(size);
  const upload = media.put(key, fixedLength.readable, { httpMetadata: { contentType } });
  try {
    await body.pipeTo(fixedLength.writable);
    return await upload;
  } catch (error) {
    await fixedLength.writable.abort(error).catch(() => undefined);
    await upload.catch(() => undefined);
    throw error;
  }
}
