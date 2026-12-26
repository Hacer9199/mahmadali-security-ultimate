"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import { uploadFileInChunks } from "../lib/chunked-upload-client";
import type { StoredVideo, VideoStatus } from "../lib/videos-store";

type ApiResponse = { videos?: StoredVideo[]; video?: StoredVideo; deleted?: boolean; error?: string; warning?: string };

function formatBytes(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} КБ`
    : bytes < 1024 * 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
      : `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} ГБ`;
}

async function responseJson(response: Response) {
  return response.json() as Promise<ApiResponse>;
}

export default function VideoManager() {
  const [videos, setVideos] = useState<StoredVideo[]>([]);
  const [editing, setEditing] = useState<StoredVideo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const loadVideos = useCallback(async () => {
    try {
      const response = await fetch("/api/videos", { credentials: "same-origin", cache: "no-store" });
      const result = await responseJson(response);
      if (!response.ok) throw new Error(result.error ?? "Рӯйхати видеоҳоро бор кардан нашуд.");
      setVideos(result.videos ?? []);
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Сервер дастрас нест.", error: true });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/videos", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = await responseJson(response);
        if (!response.ok) throw new Error(result.error ?? "Рӯйхати видеоҳоро бор кардан нашуд.");
        if (active) setVideos(result.videos ?? []);
      })
      .catch((error: unknown) => {
        if (active) setMessage({ text: error instanceof Error ? error.message : "Сервер дастрас нест.", error: true });
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function saveVideo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const title = String(data.get("title") ?? "").trim();
    const description = String(data.get("description") ?? "").trim();
    const status = String(data.get("status")) as VideoStatus;
    const videoFile = data.get("video");
    const thumbnailFile = data.get("thumbnail");
    const removeThumbnail = data.get("removeThumbnail") === "true";

    if (title.length === 0 || title.length > 120 || description.length > 2000) {
      setMessage({ text: "Ном бояд то 120 ва тавсиф то 2000 аломат бошад.", error: true });
      return;
    }
    if (!editing && (!(videoFile instanceof File) || videoFile.size === 0)) {
      setMessage({ text: "Файли видео интихоб кунед.", error: true });
      return;
    }
    if (videoFile instanceof File && videoFile.size > 1024 * 1024 * 1024) {
      setMessage({ text: "Андозаи видео набояд аз 1 ГБ зиёд бошад.", error: true });
      return;
    }
    if (thumbnailFile instanceof File && thumbnailFile.size > 8 * 1024 * 1024) {
      setMessage({ text: "Андозаи Thumbnail набояд аз 8 МБ зиёд бошад.", error: true });
      return;
    }

    setIsSaving(true);
    setMessage(null);
    let savedVideo: StoredVideo | null = null;
    try {
      if (editing) {
        const metadataResponse = await fetch(`/api/videos/${editing.id}`, {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, description, status }),
        });
        const metadata = await responseJson(metadataResponse);
        if (!metadataResponse.ok || !metadata.video) throw new Error(metadata.error ?? "Тағйироти видео сабт нашуд.");
        savedVideo = metadata.video;

        if (videoFile instanceof File && videoFile.size > 0) {
          const chunked = await uploadFileInChunks(videoFile, {
            kind: "video",
            title,
            description,
            status,
            replaceVideoId: editing.id,
          }, (uploaded, total) => setMessage({ text: `Боркунии видео: ${Math.floor((uploaded / total) * 100)}%`, error: false }));
          if (chunked) {
            savedVideo = chunked.video as StoredVideo;
          } else {
            const query = new URLSearchParams({ filename: videoFile.name });
            const response = await fetch(`/api/videos/${editing.id}/media?${query}`, {
              method: "PUT",
              credentials: "same-origin",
              headers: { "Content-Type": "application/octet-stream" },
              body: videoFile,
            });
            const result = await responseJson(response);
            if (!response.ok || !result.video) throw new Error(result.error ?? "Иваз кардани файли видео ноком шуд.");
            savedVideo = result.video;
          }
        }
      } else if (videoFile instanceof File) {
        const chunked = await uploadFileInChunks(videoFile, { kind: "video", title, description, status }, (uploaded, total) => {
          setMessage({ text: `Боркунии видео: ${Math.floor((uploaded / total) * 100)}%`, error: false });
        });
        if (chunked) {
          savedVideo = chunked.video as StoredVideo;
        } else {
          const query = new URLSearchParams({ title, description, status, filename: videoFile.name });
          const response = await fetch(`/api/videos?${query}`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/octet-stream" },
            body: videoFile,
          });
          const result = await responseJson(response);
          if (!response.ok || !result.video) throw new Error(result.error ?? "Бор кардани видео ноком шуд.");
          savedVideo = result.video;
        }
      }

      if (savedVideo && thumbnailFile instanceof File && thumbnailFile.size > 0) {
        const query = new URLSearchParams({ filename: thumbnailFile.name });
        const response = await fetch(`/api/videos/${savedVideo.id}/thumbnail?${query}`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": thumbnailFile.type || "application/octet-stream" },
          body: thumbnailFile,
        });
        const result = await responseJson(response);
        if (!response.ok || !result.video) {
          throw new Error(`Видео сабт шуд, аммо thumbnail сабт нашуд: ${result.error ?? "хатои сервер"}`);
        }
        savedVideo = result.video;
      } else if (editing && removeThumbnail && savedVideo?.thumbnail) {
        const response = await fetch(`/api/videos/${editing.id}/thumbnail`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        const result = await responseJson(response);
        if (!response.ok || !result.video) throw new Error(result.error ?? "Нест кардани thumbnail ноком шуд.");
      }

      setMessage({ text: editing ? "Тағйироти видео сабт шуд." : "Видео ба сервер бор ва сабт шуд.", error: false });
      setEditing(null);
      form.reset();
    } catch (error) {
      if (!editing && savedVideo) setEditing(savedVideo);
      setMessage({ text: error instanceof Error ? error.message : "Видеоро сабт кардан нашуд.", error: true });
    } finally {
      setIsLoading(true);
      await loadVideos();
      setIsSaving(false);
    }
  }

  async function changeStatus(video: StoredVideo, status: VideoStatus) {
    setMessage(null);
    try {
      const response = await fetch(`/api/videos/${video.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const result = await responseJson(response);
      if (!response.ok) throw new Error(result.error ?? "Ҳолати видео тағйир дода нашуд.");
      setMessage({ text: status === "published" ? "Видео нашр шуд." : "Видео пинҳон шуд.", error: false });
      setIsLoading(true);
      await loadVideos();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Сервер дастрас нест.", error: true });
    }
  }

  async function removeVideo(video: StoredVideo) {
    if (!window.confirm(`Оё мутмаин ҳастед, ки видеои «${video.title}»-ро пурра нест кардан мехоҳед?`)) return;
    setMessage(null);
    try {
      const response = await fetch(`/api/videos/${video.id}`, { method: "DELETE", credentials: "same-origin" });
      const result = await responseJson(response);
      if (!response.ok || !result.deleted) throw new Error(result.error ?? "Видео нест карда нашуд.");
      if (editing?.id === video.id) setEditing(null);
      setMessage({ text: "Видео аз сервер нест карда шуд.", error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Видео нест карда нашуд.", error: true });
    } finally {
      setIsLoading(true);
      await loadVideos();
    }
  }

  return (
    <main className="site-shell video-manager-shell">
      <section className="workspace video-manager" aria-labelledby="video-manager-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">МУДИРИЯТИ МУНДАРИҶА</p>
            <h2 id="video-manager-title">Идоракунии видео</h2>
          </div>
          <span className="secure-badge">Файл дар сервер сабт мешавад</span>
        </div>

        <form className="post-form video-form" key={editing?.id ?? "new-video"} onSubmit={saveVideo}>
          <label className="field-label" htmlFor="video-title">Номи видео</label>
          <input id="video-title" name="title" type="text" maxLength={120} required defaultValue={editing?.title ?? ""} />

          <label className="field-label" htmlFor="video-description">Тавсиф</label>
          <textarea id="video-description" name="description" maxLength={2000} rows={4} defaultValue={editing?.description ?? ""} />

          <div className="post-upload-grid">
            <div>
              <label className="field-label" htmlFor="video-file">Видео {editing ? "(ихтиёрӣ барои ивазкунӣ)" : "(MP4 ё WebM; то 1 ГБ)"}</label>
              <input id="video-file" name="video" type="file" accept="video/mp4,video/webm,.mp4,.webm" required={!editing} />
              {editing && <p className="current-media">Ҳоло: {editing.file.name} · {formatBytes(editing.file.size)}</p>}
            </div>
            <div>
              <label className="field-label" htmlFor="video-thumbnail">Thumbnail (PNG, JPEG ё WebP; то 8 МБ)</label>
              <input id="video-thumbnail" name="thumbnail" type="file" accept="image/png,image/jpeg,image/webp" />
              {editing?.thumbnail && (
                <label className="remove-media"><input name="removeThumbnail" type="checkbox" value="true" /> Thumbnail-и ҳозираро нест кунед</label>
              )}
            </div>
          </div>

          <label className="field-label" htmlFor="video-status">Ҳолат</label>
          <select id="video-status" name="status" defaultValue={editing?.status ?? "published"}>
            <option value="published">Нашр (барои меҳмонон намоён)</option>
            <option value="hidden">Пинҳон (танҳо дар админ)</option>
          </select>

          <div className="post-form-actions">
            <button className="button button-primary" type="submit" disabled={isSaving}>
              {isSaving ? "Сабт шуда истодааст…" : editing ? "Сабти тағйирот" : "Бор кардан ва нашр кардан"}
            </button>
            {editing && <button className="button button-secondary" type="button" onClick={() => { setEditing(null); setMessage(null); }}>Бекор кардан</button>}
          </div>
        </form>
        {message && <p className={`feedback ${message.error ? "feedback-error" : "feedback-success"}`} role={message.error ? "alert" : "status"}>{message.text}</p>}
      </section>

      <section className="file-list-section content-post-list" aria-labelledby="saved-videos-title">
        <div className="list-heading">
          <div><p className="eyebrow">АРХИВ</p><h2 id="saved-videos-title">Видеоҳои сабтшуда</h2></div>
          <div className="post-list-actions">
            <button className="button button-secondary" type="button" onClick={() => { setIsLoading(true); void loadVideos(); }} disabled={isLoading}>
              {isLoading ? "Навсозӣ…" : "Нав кардани рӯйхат"}
            </button>
            <span className="count-badge">{videos.length} видео</span>
          </div>
        </div>
        {isLoading ? <p className="post-list-empty" role="status">Видеоҳо бор шуда истодаанд…</p> : videos.length === 0 ? (
          <p className="post-list-empty">Ҳоло видео сабт нашудааст.</p>
        ) : (
          <div className="admin-video-grid">
            {videos.map((video) => (
              <article className="admin-video-card" key={video.id}>
                {video.thumbnail && <Image src={`/api/videos/${video.id}/thumbnail`} alt={`Thumbnail: ${video.title}`} width={720} height={405} unoptimized />}
                <div className="admin-video-card-copy">
                  <div className="admin-post-card-heading">
                    <span className={`post-status-badge ${video.status === "published" ? "is-published" : "is-draft"}`}>
                      {video.status === "published" ? "Нашр шудааст" : "Пинҳон"}
                    </span>
                    <time dateTime={video.updatedAt}>{new Date(video.updatedAt).toLocaleString("tg-TJ")}</time>
                  </div>
                  <h3>{video.title}</h3>
                  <p>{video.description || "Тавсиф илова нашудааст."}</p>
                  <small>{video.file.name} · {formatBytes(video.file.size)}</small>
                  <div className="admin-post-actions">
                    <button className="button button-secondary" type="button" onClick={() => { setEditing(video); setMessage(null); }}>Таҳрир</button>
                    <button className="button button-secondary" type="button" onClick={() => void changeStatus(video, video.status === "published" ? "hidden" : "published")}>
                      {video.status === "published" ? "Пинҳон кардан" : "Намоиш додан"}
                    </button>
                    <button className="button button-danger" type="button" onClick={() => void removeVideo(video)}>Нест кардан</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
