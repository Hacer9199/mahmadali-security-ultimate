import { isAdminConfigured, isAdminRequest, isSameOriginMutation } from "../../lib/admin-auth";
import { listSocialLinks, saveSocialLinks, SocialLinksValidationError } from "../../lib/social-links-store";

function adminError() {
  if (!isAdminConfigured()) return Response.json({ error: "Калиди сервер танзим нашудааст." }, { status: 503 });
  return Response.json({ error: "Барои тағйир додани шабакаҳо ба админ ворид шавед." }, { status: 401 });
}

export async function GET(request: Request) {
  try {
    const links = await listSocialLinks();
    const visibleLinks = isAdminRequest(request)
      ? links
      : links.filter((link) => link.enabled && link.username && link.url);
    return Response.json({ links: visibleLinks }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Failed to read social links.", error);
    return Response.json({ error: "Шабакаҳои иҷтимоиро аз сервер хондан нашуд." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  if (!isAdminRequest(request)) return adminError();
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return Response.json({ error: "Маълумоти шабакаҳо бояд JSON бошад." }, { status: 400 });
  }

  try {
    const links = await saveSocialLinks((input as { links?: unknown } | null)?.links);
    return Response.json({ links }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SocialLinksValidationError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("Failed to save social links.", error);
    return Response.json({ error: "Танзимоти шабакаҳоро дар сервер сабт кардан нашуд." }, { status: 500 });
  }
}
