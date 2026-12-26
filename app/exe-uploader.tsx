"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { uploadFileInChunks } from "./lib/chunked-upload-client";

type UploadedProgram = {
  id: string;
  name: string;
  size: number;
  sha256: string;
  createdAt: string;
};

type ApiResponse = {
  file?: UploadedProgram;
  files?: UploadedProgram[];
  error?: string;
};

const MAX_FILE_SIZE = 4 * 1024 * 1024 * 1024;

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} ГБ`;
}

export default function ExeUploader() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploads, setUploads] = useState<UploadedProgram[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
    setMessage(null);

    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".exe")) {
      setSelectedFile(null);
      setMessage({ text: "Лутфан танҳо файли .exe интихоб кунед.", error: true });
      event.target.value = "";
    } else if (file.size > MAX_FILE_SIZE) {
      setSelectedFile(null);
      setMessage({ text: "Андозаи файл набояд аз 4 ГБ зиёд бошад.", error: true });
      event.target.value = "";
    }
  }

  const loadUploads = useCallback(async () => {
    try {
      const response = await fetch("/api/uploads", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const result = (await response.json()) as ApiResponse;
      if (!response.ok) throw new Error(result.error ?? "Рӯйхатро бор кардан нашуд.");
      setUploads(result.files ?? []);
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Хатои номаълум.", error: true });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/uploads", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as ApiResponse;
        if (!response.ok) throw new Error(result.error ?? "Рӯйхати файлҳоро бор кардан нашуд.");
        if (active) setUploads(result.files ?? []);
      })
      .catch((error: unknown) => {
        if (active) setMessage({ text: error instanceof Error ? error.message : "Хатои номаълум.", error: true });
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function uploadFile() {
    if (!selectedFile) {
      setMessage({ text: "Аввал файли .exe-ро интихоб кунед.", error: true });
      return;
    }
    setIsUploading(true);
    setMessage(null);
    try {
      const chunked = await uploadFileInChunks(selectedFile, { kind: "exe" }, (uploaded, total) => {
        setMessage({ text: `Боркунӣ: ${Math.floor((uploaded / total) * 100)}%`, error: false });
      });
      let result: ApiResponse;
      if (chunked) {
        result = chunked as ApiResponse;
      } else {
        const query = new URLSearchParams({ filename: selectedFile.name });
        const response = await fetch(`/api/uploads?${query}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          credentials: "same-origin",
          body: selectedFile,
        });
        result = (await response.json()) as ApiResponse;
        if (!response.ok) throw new Error(result.error ?? "Файлро бор кардан нашуд.");
      }
      if (result.file) setUploads((current) => [result.file!, ...current]);
      setSelectedFile(null);
      setMessage({ text: "Файл бо муваффақият ба нигоҳдории хусусии сервер бор шуд.", error: false });
      const input = document.getElementById("exe-file") as HTMLInputElement | null;
      if (input) input.value = "";
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "Хатои номаълум.", error: true });
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <main className="site-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="MAHMADALI SECURITY ULTIMATE — саҳифаи асосӣ">
          <span className="brand-mark" aria-hidden="true">MS</span>
          <span className="brand-name">MAHMADALI <span>SECURITY ULTIMATE</span></span>
        </Link>
        <span className="topbar-label"><span className="status-dot" /> Панели идоракунӣ</span>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">МУДИРИЯТИ БАРНОМАҲО</p>
          <h1>Файлҳои барномаро<br /><span>илова кунед</span></h1>
          <p className="hero-description">
            Файли насбкунии EXE-ро аз компютер интихоб карда, ба нигоҳдории хусусии сервер бор кунед.
          </p>
        </div>
        <div className="hero-graphic" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="shield-symbol">✓</div>
          <span className="graphic-spark spark-one">✦</span>
          <span className="graphic-spark spark-two">✧</span>
        </div>
      </section>

      <section className="workspace" aria-label="Боркунии файл">
        <div className="section-heading">
          <div>
            <p className="eyebrow">БОРКУНИИ НАВ</p>
            <h2>Иловаи файли EXE</h2>
          </div>
          <span className="secure-badge"><span aria-hidden="true">▣</span> Нигоҳдории хусусӣ</span>
        </div>

        <div className="upload-grid">
          <div className="upload-column">
            <label className="field-label file-label" htmlFor="exe-file">Файли барнома</label>
            <div className="file-picker">
              <input
                id="exe-file"
                className="visually-hidden"
                type="file"
                accept=".exe,application/vnd.microsoft.portable-executable,application/x-msdownload"
                onChange={chooseFile}
              />
              <label className="dropzone" htmlFor="exe-file">
                <span className="upload-icon" aria-hidden="true">↑</span>
                <span className="dropzone-title">{selectedFile ? selectedFile.name : "Файли .exe-ро интихоб кунед"}</span>
                <span className="dropzone-hint">
                  {selectedFile ? `${formatBytes(selectedFile.size)} · тайёр барои боркунӣ` : "Аз C:, D: ё ягон ҷузвдони компютер интихоб кунед"}
                </span>
                <span className="browse-link">Интихоби файл</span>
              </label>
            </div>

            <button className="button button-primary" type="button" onClick={uploadFile} disabled={isUploading}>
              <span aria-hidden="true">↑</span> {isUploading ? "Бор шуда истодааст…" : "Бор кардани файл"}
            </button>
            {message && <p className={`feedback ${message.error ? "feedback-error" : "feedback-success"}`} role="status">{message.text}</p>}
          </div>

          <aside className="upload-notes">
            <div className="note-icon" aria-hidden="true">i</div>
            <h3>Чӣ тавр кор мекунад?</h3>
            <ul>
              <li>Тугмаи интихобро пахш карда, файлро дар диски C: ё D: пайдо кунед.</li>
              <li>Танҳо файлҳои `.exe` то 4 ГБ қабул мешаванд.</li>
              <li>Файлҳо дар сервер нигоҳ дошта мешаванд ва ҳамчун зеркашӣ дастрас нестанд.</li>
            </ul>
            <div className="security-note">
              <span aria-hidden="true">◇</span>
              <p>Файл иҷро намешавад. Браузер дискҳоро худкор намесанҷад — файлро дастӣ интихоб кунед.</p>
            </div>
            <p className="setup-note">Барои фаъол кардан, дар `.env.local` тағйирёбандаи `UPLOAD_ADMIN_TOKEN`-ро бо калиди тасодуфии ҳадди ақал 32-аломатӣ муайян кунед.</p>
          </aside>
        </div>
      </section>

      <section className="file-list-section" aria-labelledby="uploads-title">
        <div className="list-heading">
          <div>
            <p className="eyebrow">АРХИВ</p>
            <h2 id="uploads-title">Файлҳои боршуда</h2>
          </div>
          <div className="post-list-actions">
            <button className="button button-secondary" type="button" onClick={() => { setIsLoading(true); setMessage(null); void loadUploads(); }} disabled={isLoading}>
              {isLoading ? "Навсозӣ…" : "Нав кардани рӯйхат"}
            </button>
            <span className="count-badge">{uploads.length} файл</span>
          </div>
        </div>
        {uploads.length === 0 ? (
          <div className="empty-state">
              <span className="empty-icon" aria-hidden="true">▤</span>
              <p>Ҳоло файл нест</p>
              <span>Барои дидани файлҳои сабтшуда тугмаи «Нав кардани рӯйхат»-ро пахш кунед.</span>
          </div>
        ) : (
          <div className="file-list">
            {uploads.map((file) => (
              <article className="file-card" key={file.id}>
                <span className="exe-icon" aria-hidden="true">EXE</span>
                <div className="file-info">
                  <h3>{file.name}</h3>
                  <p>{formatBytes(file.size)} <span>·</span> {new Date(file.createdAt).toLocaleString("tg-TJ")}</p>
                  {file.sha256 ? <code>SHA-256: {file.sha256}</code> : <code>SHA-256 барои қисм-қисм боршуда ҳисоб нашудааст.</code>}
                </div>
                <span className="stored-badge">Дар сервер</span>
              </article>
            ))}
          </div>
        )}
      </section>

      <footer className="footer">
        <span>© 2026 MAHMADALI SECURITY ULTIMATE</span>
        <span>Нигоҳдории бехатари файлҳо</span>
      </footer>
    </main>
  );
}
