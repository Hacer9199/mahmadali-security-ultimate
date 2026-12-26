import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { getCloudflareStorage } from "./cloudflare-storage";
import { defaultSocialLinks, socialPlatforms, type SocialLink, type SocialPlatformId } from "../social-links";

const socialLinksFile = path.join(process.cwd(), "data", "social-links.json");
export class SocialLinksValidationError extends Error {}

const officialHosts: Record<SocialPlatformId, string[]> = {
  tiktok: ["tiktok.com"],
  instagram: ["instagram.com"],
  telegram: ["t.me", "telegram.me", "telegram.org"],
  whatsapp: ["wa.me", "whatsapp.com"],
  twitch: ["twitch.tv"],
};
let mutationQueue: Promise<void> = Promise.resolve();

function parseSocialLinks(value: unknown): SocialLink[] {
  if (!Array.isArray(value) || value.length !== socialPlatforms.length) {
    throw new SocialLinksValidationError("Ҳамаи панҷ шабака бояд пешниҳод шаванд.");
  }

  const parsed = new Map<SocialPlatformId, SocialLink>();
  for (const item of value) {
    if (typeof item !== "object" || item === null) throw new SocialLinksValidationError("Маълумоти шабака нодуруст аст.");
    const candidate = item as Record<string, unknown>;
    const platform = socialPlatforms.find(({ id }) => id === candidate.id);
    if (!platform || parsed.has(platform.id)) throw new SocialLinksValidationError("Шабакаи ношинос ё такрорӣ ёфт шуд.");
    if (typeof candidate.username !== "string" || candidate.username.trim().length > 80) {
      throw new SocialLinksValidationError("Username набояд аз 80 аломат зиёд бошад.");
    }
    if (typeof candidate.url !== "string" || candidate.url.trim().length > 300) {
      throw new SocialLinksValidationError("Пайванди шабака нодуруст аст.");
    }
    if (typeof candidate.enabled !== "boolean") throw new SocialLinksValidationError("Ҳолати намоиши шабака нодуруст аст.");
    if (!Number.isInteger(candidate.order) || Number(candidate.order) < 1 || Number(candidate.order) > 99) {
      throw new SocialLinksValidationError("Тартиби намоиш бояд аз 1 то 99 бошад.");
    }

    const username = candidate.username.trim();
    const url = candidate.url.trim();
    if (candidate.enabled && (!username || !url)) {
      throw new SocialLinksValidationError(`Барои намоиши ${platform.name} username ва URL ворид кунед.`);
    }
    if (url) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        throw new SocialLinksValidationError(`URL-и ${platform.name} дуруст нест.`);
      }
      const hostname = parsedUrl.hostname.toLowerCase().replace(/\.$/, "");
      const isOfficialHost = officialHosts[platform.id].some((host) => hostname === host || hostname.endsWith(`.${host}`));
      if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password || !isOfficialHost) {
        throw new SocialLinksValidationError(`Барои ${platform.name} танҳо URL-и HTTPS аз домени расмӣ қабул мешавад.`);
      }
    }

    parsed.set(platform.id, {
      id: platform.id,
      username,
      url,
      enabled: candidate.enabled,
      order: Number(candidate.order),
    });
  }

  return socialPlatforms.map(({ id }) => parsed.get(id)!).sort((first, second) => first.order - second.order);
}

export async function listSocialLinks() {
  const storage = await getCloudflareStorage();
  if (storage) {
    const { results } = await storage.db.prepare(
      "SELECT id, username, url, enabled, display_order FROM social_links ORDER BY display_order ASC",
    ).all<{ id: SocialPlatformId; username: string; url: string; enabled: number; display_order: number }>();
    if (results.length === 0) return [...defaultSocialLinks];
    return results.map((link) => ({
      id: link.id,
      username: link.username,
      url: link.url,
      enabled: link.enabled === 1,
      order: link.display_order,
    }));
  }

  try {
    const value: unknown = JSON.parse(await readFile(socialLinksFile, "utf8"));
    return parseSocialLinks(value);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [...defaultSocialLinks];
    throw error;
  }
}

async function writeSocialLinks(links: SocialLink[]) {
  await mkdir(path.dirname(socialLinksFile), { recursive: true });
  const temporaryFile = `${socialLinksFile}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryFile, JSON.stringify(links, null, 2), { encoding: "utf8", flag: "wx" });
    await rename(temporaryFile, socialLinksFile);
  } catch (error) {
    await unlink(temporaryFile).catch(() => undefined);
    throw error;
  }
}

export async function saveSocialLinks(value: unknown) {
  const links = parseSocialLinks(value);
  const storage = await getCloudflareStorage();
  if (storage) {
    await storage.db.batch([
      storage.db.prepare("DELETE FROM social_links"),
      ...links.map((link) => storage.db.prepare(
        "INSERT INTO social_links (id, username, url, enabled, display_order) VALUES (?, ?, ?, ?, ?)",
      ).bind(link.id, link.username, link.url, link.enabled ? 1 : 0, link.order)),
    ]);
    return links;
  }

  const operation = mutationQueue.then(async () => {
    await writeSocialLinks(links);
    return links;
  });
  mutationQueue = operation.then(() => undefined, () => undefined);
  return operation;
}
