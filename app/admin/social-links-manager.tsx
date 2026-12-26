"use client";

import { useEffect, useState } from "react";
import { socialPlatforms, type SocialLink, type SocialPlatformId } from "../social-links";

type ApiResponse = { links?: SocialLink[]; error?: string };

export default function SocialLinksManager() {
  const [links, setLinks] = useState<SocialLink[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/social-links", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as ApiResponse;
        if (!response.ok) throw new Error(result.error ?? "Шабакаҳоро аз сервер хондан нашуд.");
        if (active) setLinks(result.links ?? []);
      })
      .catch((error: unknown) => {
        if (active) setMessage({ text: error instanceof Error ? error.message : "Сервер дастрас нест.", error: true });
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function updateLink(id: SocialPlatformId, patch: Partial<SocialLink>) {
    setLinks((current) => current.map((link) => link.id === id ? { ...link, ...patch } : link));
  }

  async function saveLinks(event: { preventDefault: () => void; currentTarget: HTMLFormElement }) {
    event.preventDefault();
    setIsSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/social-links", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ links }),
      });
      const result = (await response.json()) as ApiResponse;
      if (!response.ok) {
        setMessage({ text: result.error ?? "Танзимот сабт нашуд.", error: true });
        return;
      }
      setLinks(result.links ?? links);
      setMessage({ text: "Танзимоти шабакаҳо дар сервер сабт шуданд.", error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Сервер дастрас нест.", error: true });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <main className="site-shell social-manager-shell">
      <section className="workspace social-manager" aria-labelledby="social-manager-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">ПАЙВАНДҲОИ ОММАВӢ</p>
            <h2 id="social-manager-title">Шабакаҳои иҷтимоӣ</h2>
          </div>
          <span className="secure-badge">Танҳо админ тағйир медиҳад</span>
        </div>
        <p className="social-manager-description">Username ва пайванди расмиро илова кунед. Танҳо шабакаҳои фаъол дар саҳифаи асосӣ нишон дода мешаванд.</p>
        {isLoading ? <p className="post-list-empty" role="status">Танзимот бор шуда истодаанд…</p> : (
          <form className="social-admin-grid" onSubmit={saveLinks}>
            {links.map((link) => {
              const platform = socialPlatforms.find(({ id }) => id === link.id);
              if (!platform) return null;
              return (
                <article className="social-admin-card" key={link.id}>
                  <div className="social-admin-heading">
                    <span className={`social-platform-mark social-platform-mark--${platform.className}`} aria-hidden="true">{platform.mark}</span>
                    <h3>{platform.name}</h3>
                    <label className="social-enabled-toggle">
                      <input
                        type="checkbox"
                        checked={link.enabled}
                        onChange={(event) => updateLink(link.id, { enabled: event.target.checked })}
                      />
                      Фаъол
                    </label>
                  </div>
                  <label className="field-label" htmlFor={`${link.id}-username`}>Username ё номи аккаунт</label>
                  <input
                    id={`${link.id}-username`}
                    type="text"
                    maxLength={80}
                    value={link.username}
                    onChange={(event) => updateLink(link.id, { username: event.target.value })}
                    placeholder="@username"
                  />
                  <label className="field-label" htmlFor={`${link.id}-url`}>Пайванди мустақим (HTTPS)</label>
                  <input
                    id={`${link.id}-url`}
                    type="url"
                    maxLength={300}
                    value={link.url}
                    onChange={(event) => updateLink(link.id, { url: event.target.value })}
                    placeholder={`https://${platform.id === "telegram" ? "t.me" : platform.id === "whatsapp" ? "wa.me" : platform.id === "twitch" ? "twitch.tv" : `${platform.id}.com`}/...`}
                  />
                  <label className="field-label" htmlFor={`${link.id}-order`}>Тартиби намоиш</label>
                  <input
                    id={`${link.id}-order`}
                    type="number"
                    min={1}
                    max={99}
                    value={link.order}
                    onChange={(event) => updateLink(link.id, { order: Number(event.target.value) })}
                  />
                </article>
              );
            })}
            <div className="social-manager-actions">
              <button className="button button-primary" type="submit" disabled={isSaving || links.length !== socialPlatforms.length}>
                {isSaving ? "Сабт шуда истодааст…" : "Сабти танзимот"}
              </button>
            </div>
          </form>
        )}
        {message && <p className={`feedback ${message.error ? "feedback-error" : "feedback-success"}`} role={message.error ? "alert" : "status"}>{message.text}</p>}
      </section>
    </main>
  );
}
