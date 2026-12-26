import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../lib/admin-auth";
import {
  createVideo,
  InvalidVideoError,
  listVideos,
  MAX_VIDEO_SIZE,
  removeVideoAssets,
  storeVideoFile,
  VideoContentLengthRequiredError,
  VideoTooLargeError,
  type VideoStatus,
} from "../../lib/videos-store";

function adminError() {
  if (!isAdminConfigured()) return Response.json({ error: "Калиди сервер танзим нашудааст." }, { status: 503 });
  return Response.json({ error: "Барои ин амал ворид шудан лозим аст." }, { status: 401 });
}

function isStatus(value: string | null): value is VideoStatus {
  return value === "published" || value === "hidden";
}

export async function GET(request: Request) {
  try {
    const videos = await listVideos();
    const visibleVideos = (await isAdminRequest(request)) ? videos : videos.filter((video) => video.status === "published");
    return Response.json({ videos: visibleVideos }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to read videos.", error);
    return Response.json({ error: "Видеоҳо аз нигоҳдории сервер хонда нашуданд." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isAdminRequest(request))) return adminError();
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }

  const parameters = new URL(request.url).searchParams;
  const title = parameters.get("title")?.trim() ?? "";
  const description = parameters.get("description")?.trim() ?? "";
  const filename = parameters.get("filename") ?? "";
  const status = parameters.get("status");
  if (!title || title.length > 120 || description.length > 2000 || !isStatus(status)) {
    return Response.json({ error: "Номи видео, тавсиф ва ҳолати дурустро ворид кунед." }, { status: 400 });
  }

  const contentLength = request.headers.get("content-length");
  let expectedSize: number | undefined;
  if (contentLength !== null) {
    expectedSize = Number(contentLength);
    if (!/^\d+$/.test(contentLength) || !Number.isSafeInteger(expectedSize)) {
      return Response.json({ error: "Андозаи дархост нодуруст аст." }, { status: 400 });
    }
    if (expectedSize > MAX_VIDEO_SIZE) {
      return Response.json({ error: "Андозаи видео набояд аз 1 ГБ зиёд бошад." }, { status: 413 });
    }
  }

  let file;
  try {
    file = await storeVideoFile(request.body, filename, expectedSize);
    const video = await createVideo({ title, description, status, file });
    return Response.json({ video }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (file) await removeVideoAssets([file]).catch(() => undefined);
    if (error instanceof VideoTooLargeError) {
      return Response.json({ error: "Андозаи видео набояд аз 1 ГБ зиёд бошад." }, { status: 413 });
    }
    if (error instanceof VideoContentLengthRequiredError) {
      return Response.json({ error: "Дархост бояд Content-Length дошта бошад." }, { status: 411 });
    }
    if (error instanceof InvalidVideoError) return Response.json({ error: error.message }, { status: 415 });
    console.error("Failed to store a video.", error);
    return Response.json({ error: "Видеоро дар сервер сабт кардан нашуд." }, { status: 500 });
  }
}
