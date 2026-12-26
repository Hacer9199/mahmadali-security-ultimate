import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ADMIN_SESSION_COOKIE = "safeshield_admin_session";
export const ADMIN_SESSION_MAX_AGE = 8 * 60 * 60;

function getAdminSecret() {
  const secret = process.env.UPLOAD_ADMIN_TOKEN;
  return secret && secret.length >= 32 ? secret : null;
}

export function isAdminConfigured() {
  return getAdminSecret() !== null;
}

export function verifyAdminKey(supplied: string) {
  const expected = getAdminSecret();
  if (!expected) return false;

  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

export function createAdminSession() {
  const secret = getAdminSecret();
  if (!secret) throw new Error("Admin authentication is not configured.");

  const expiresAt = Math.floor(Date.now() / 1000) + ADMIN_SESSION_MAX_AGE;
  const payload = `${expiresAt}.${randomBytes(32).toString("base64url")}`;
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function adminSessionCookie(value: string, maxAge = ADMIN_SESSION_MAX_AGE) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${ADMIN_SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function firstForwardedValue(headers: Headers, name: string) {
  const value = headers.get(name)?.split(",", 1)[0]?.trim();
  return value || null;
}

function requestOrigin(request: Request) {
  const requestUrl = new URL(request.url);
  const host = firstForwardedValue(request.headers, "x-forwarded-host")
    ?? request.headers.get("host")?.trim()
    ?? requestUrl.host;
  const protocol = firstForwardedValue(request.headers, "x-forwarded-proto")
    ?? requestUrl.protocol.slice(0, -1);

  if (!host || !/^https?$/i.test(protocol)) return null;

  try {
    const url = new URL(`${protocol.toLowerCase()}://${host}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function isSameOriginMutation(request: Request) {
  const expectedOrigin = requestOrigin(request);
  if (!expectedOrigin) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer");
  if (!referer) return false;
  try {
    return new URL(referer).origin === expectedOrigin;
  } catch {
    return false;
  }
}

export function isAdminRequest(request: Request) {
  const secret = getAdminSecret();
  if (!secret) return false;

  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
  if (!cookie) return false;

  const value = cookie.slice(ADMIN_SESSION_COOKIE.length + 1);
  const [expiresAt, nonce, suppliedSignature, ...extra] = value.split(".");
  if (!expiresAt || !nonce || !suppliedSignature || extra.length > 0 || !/^\d+$/.test(expiresAt)) return false;
  if (!/^[\da-zA-Z_-]{40,50}$/.test(nonce) || !/^([\da-zA-Z_-]{40,50})$/.test(suppliedSignature)) return false;
  if (Number(expiresAt) <= Math.floor(Date.now() / 1000)) return false;

  const payload = `${expiresAt}.${nonce}`;
  const expectedSignature = Buffer.from(createHmac("sha256", secret).update(payload).digest("base64url"));
  const actualSignature = Buffer.from(suppliedSignature);
  return expectedSignature.length === actualSignature.length && timingSafeEqual(expectedSignature, actualSignature);
}
