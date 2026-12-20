import {
  ADMIN_SESSION_MAX_AGE,
  adminSessionCookie,
  createAdminSession,
  isAdminConfigured,
  isAdminRequest,
  isSameOriginMutation,
  verifyAdminKey,
} from "../../../lib/admin-auth";

function redirectToAdmin(request: Request, result: string) {
  const location = new URL(`/admin?login=${result}`, request.url);
  return new Response(null, {
    status: 303,
    headers: { Location: location.toString(), "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  return Response.json(
    { authenticated: isAdminConfigured() && (await isAdminRequest(request)) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }
  if (!isAdminConfigured()) return redirectToAdmin(request, "configuration");

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ error: "Маълумоти воридшавӣ нодуруст аст." }, { status: 400 });
  }

  const key = formData.get("key");
  if (typeof key !== "string" || !verifyAdminKey(key)) return redirectToAdmin(request, "invalid");

  const headers = new Headers({
    Location: new URL("/admin?login=success", request.url).toString(),
    "Cache-Control": "no-store",
    "Set-Cookie": adminSessionCookie(createAdminSession(), ADMIN_SESSION_MAX_AGE),
  });
  return new Response(null, { status: 303, headers });
}

export async function DELETE(request: Request) {
  if (!isSameOriginMutation(request)) {
    return Response.json({ error: "Дархост бояд аз ҳамин сайт фиристода шавад." }, { status: 403 });
  }
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      "Set-Cookie": adminSessionCookie("", 0),
    },
  });
}
