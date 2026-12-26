export type ChunkUploadMetadata = {
  kind: "exe" | "video";
  title?: string;
  description?: string;
  status?: "published" | "hidden";
  replaceVideoId?: string;
};

type UploadProgress = (uploadedBytes: number, totalBytes: number) => void;

async function responseJson(response: Response) {
  return response.json() as Promise<Record<string, unknown> & { error?: string }>;
}

export async function uploadFileInChunks(
  file: File,
  metadata: ChunkUploadMetadata,
  onProgress?: UploadProgress,
): Promise<Record<string, unknown> | null> {
  const runtimeResponse = await fetch("/api/runtime", { cache: "no-store", credentials: "same-origin" });
  const runtime = await responseJson(runtimeResponse);
  if (!runtimeResponse.ok) throw new Error(runtime.error ?? "Танзимоти сервер хонда нашуд.");
  if (!runtime.chunkedUploads) return null;

  const startResponse = await fetch("/api/upload-sessions", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: metadata.kind, filename: file.name, size: file.size, metadata }),
  });
  const start = await responseJson(startResponse);
  if (!startResponse.ok || typeof start.id !== "string" || typeof start.partSize !== "number") {
    throw new Error(start.error ?? "Боркунии қисм-қисм оғоз нашуд.");
  }

  const sessionId = start.id;
  const partSize = start.partSize;
  const totalParts = Math.ceil(file.size / partSize);
  const uploadedParts: Array<{ partNumber: number; etag: string }> = new Array(totalParts);
  let uploadedBytes = 0;
  let nextPart = 0;
  let stopWorkers = false;

  try {
    const worker = async () => {
      while (!stopWorkers) {
        const index = nextPart++;
        if (index >= totalParts) return;
        const startOffset = index * partSize;
        const chunk = file.slice(startOffset, Math.min(startOffset + partSize, file.size));
        try {
          const response = await fetch(`/api/upload-sessions/${sessionId}?partNumber=${index + 1}`, {
            method: "PUT",
            credentials: "same-origin",
            headers: {
              "Content-Type": "application/octet-stream",
              "X-Upload-Part-Size": String(chunk.size),
            },
            body: chunk,
          });
          const result = await responseJson(response);
          if (!response.ok || typeof result.etag !== "string") {
            throw new Error(result.error ?? `Қисми ${index + 1} сабт нашуд.`);
          }
          uploadedParts[index] = { partNumber: index + 1, etag: result.etag };
          uploadedBytes += chunk.size;
          onProgress?.(uploadedBytes, file.size);
        } catch (error) {
          stopWorkers = true;
          throw error;
        }
      }
    };

    const results = await Promise.allSettled(Array.from({ length: Math.min(3, totalParts) }, () => worker()));
    const failedResult = results.find((result) => result.status === "rejected");
    if (failedResult?.status === "rejected") throw failedResult.reason;

    const completeResponse = await fetch(`/api/upload-sessions/${sessionId}/complete`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parts: uploadedParts }),
    });
    const complete = await responseJson(completeResponse);
    if (!completeResponse.ok) throw new Error(complete.error ?? "Боркунӣ анҷом дода нашуд.");
    return complete;
  } catch (error) {
    await fetch(`/api/upload-sessions/${sessionId}`, { method: "DELETE", credentials: "same-origin" }).catch(() => undefined);
    throw error;
  }
}
