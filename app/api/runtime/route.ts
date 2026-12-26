import { getCloudflareStorage } from "../../lib/cloudflare-storage";

export async function GET() {
  try {
    const storage = await getCloudflareStorage();
    return Response.json({ chunkedUploads: storage !== null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Cloudflare storage is not configured.", error);
    return Response.json({ error: "Хидмати нигоҳдории Cloudflare танзим нашудааст." }, { status: 503 });
  }
}
