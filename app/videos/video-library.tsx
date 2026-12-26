"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { StoredVideo } from "../lib/videos-store";

type ApiResponse = { videos?: StoredVideo[]; error?: string };

function formatBytes(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} КБ`
    : bytes < 1024 * 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
      : `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} ГБ`;
}

export default function VideoLibrary() {
  const [videos, setVideos] = useState<StoredVideo[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/videos", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as ApiResponse;
        if (!response.ok) throw new Error(result.error ?? "Видеоҳои серверро бор кардан нашуд.");
        if (active) setVideos(result.videos ?? []);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Сервер дастрас нест.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const filteredVideos = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return videos
      .filter((video) => video.title.toLocaleLowerCase().includes(needle))
      .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
  }, [videos, query]);

  return (
    <main className="site-videos-page">
      <header className="video-page-header">
        <Link className="brand" href="/" aria-label="Бозгашт ба саҳифаи асосӣ">
          <span className="brand-mark" aria-hidden="true">MS</span>
          <span className="brand-name">MAHMADALI <span>SECURITY ULTIMATE</span></span>
        </Link>
        <Link className="button button-secondary" href="/">Саҳифаи асосӣ</Link>
      </header>
      <section className="video-library-content" aria-labelledby="video-page-title">
        <p className="eyebrow">НАШРИ АДМИН</p>
        <h1 id="video-page-title">Видеоҳои омӯзишӣ</h1>
        <p className="video-library-lead">Видеоҳои нашршуда аз навтарин ба кӯҳнатарин нишон дода мешаванд.</p>
        <label className="video-library-search">
          <span aria-hidden="true">⌕</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Ҷустуҷӯ аз рӯи номи видео…" aria-label="Ҷустуҷӯи видео аз рӯи ном" />
        </label>

        {loading ? <p className="video-library-message" role="status">Видеоҳо бор шуда истодаанд…</p> : null}
        {!loading && error ? <p className="video-library-message feedback-error" role="alert">{error}</p> : null}
        {!loading && !error && filteredVideos.length === 0 ? (
          <p className="video-library-message" role="status">{videos.length ? "Бо ин ном видео ёфт нашуд." : "Ҳоло видеои нашршуда нест."}</p>
        ) : null}

        <div className="public-video-grid">
          {filteredVideos.map((video) => (
            <article className="public-video-card" key={video.id}>
              <video controls preload="metadata" playsInline poster={video.thumbnail ? `/api/videos/${video.id}/thumbnail` : undefined}>
                <source src={`/api/videos/${video.id}/media`} type={video.file.mimeType} />
                Браузери шумо навозиши ин видеоро дастгирӣ намекунад.
              </video>
              <div className="public-video-copy">
                <p className="eyebrow">{new Intl.DateTimeFormat("tg-TJ", { dateStyle: "medium" }).format(new Date(video.createdAt))} · {formatBytes(video.file.size)}</p>
                <h2>{video.title}</h2>
                {video.description && <p>{video.description}</p>}
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
