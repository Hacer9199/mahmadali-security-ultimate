"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ContentManager from "./content-manager";
import SocialLinksManager from "./social-links-manager";
import VideoManager from "./video-manager";
import ExeUploader from "../exe-uploader";

type SessionStatus = "loading" | "authenticated" | "anonymous" | "error";

export default function AdminPanel() {
  const [status, setStatus] = useState<SessionStatus>("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    const loginResult = new URLSearchParams(window.location.search).get("login");

    fetch("/api/admin/session", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Ҳолати воридшавиро аз сервер хондан нашуд.");
        const result = (await response.json()) as { authenticated: boolean };
        if (active) {
          setStatus(result.authenticated ? "authenticated" : "anonymous");
          if (loginResult === "invalid") setMessage("Калиди админ нодуруст аст.");
          if (loginResult === "configuration") setMessage("Калиди сервер танзим нашудааст. UPLOAD_ADMIN_TOKEN-ро дар муҳити сервер гузоред.");
          if (loginResult === "success") setMessage("Воридшавӣ бомуваффақият анҷом ёфт.");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setStatus("error");
          setMessage(error instanceof Error ? error.message : "Сервер дастрас нест.");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  async function logout() {
    setMessage("");
    try {
      const response = await fetch("/api/admin/session", { method: "DELETE", credentials: "same-origin" });
      if (!response.ok) throw new Error("Аз панел баромадан нашуд.");
      setStatus("anonymous");
      window.history.replaceState(null, "", "/admin");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Сервер дастрас нест.");
    }
  }

  if (status === "loading") {
    return <main className="site-shell admin-login"><p role="status">Санҷиши иҷозат…</p></main>;
  }

  if (status === "error") {
    return (
      <main className="site-shell admin-login">
        <Link className="brand" href="/" aria-label="MAHMADALI SECURITY ULTIMATE — саҳифаи асосӣ">
          <span className="brand-mark" aria-hidden="true">MS</span>
          <span className="brand-name">MAHMADALI <span>SECURITY ULTIMATE</span></span>
        </Link>
        <p className="feedback feedback-error" role="alert">{message}</p>
        <button className="button button-secondary" type="button" onClick={() => window.location.reload()}>Аз нав санҷидан</button>
      </main>
    );
  }

  if (status === "anonymous") {
    return (
      <main className="site-shell admin-login">
        <header className="topbar">
          <Link className="brand" href="/" aria-label="MAHMADALI SECURITY ULTIMATE — саҳифаи асосӣ">
            <span className="brand-mark" aria-hidden="true">MS</span>
            <span className="brand-name">MAHMADALI <span>SECURITY ULTIMATE</span></span>
          </Link>
          <span className="topbar-label">Воридшавии админ</span>
        </header>
        <section className="workspace admin-login-card">
          <p className="eyebrow">МАҲДУД БА АДМИН</p>
          <h1>Ба панели идоракунӣ ворид шавед</h1>
          <p className="admin-login-description">Калиди сервер танҳо барои тасдиқи воридшавӣ истифода мешавад; он дар браузер нигоҳ дошта намешавад.</p>
          <form className="admin-login-form" action="/api/admin/session" method="post">
            <label className="field-label" htmlFor="admin-key">Калиди админ</label>
            <input id="admin-key" name="key" type="password" autoComplete="current-password" minLength={32} required />
            <button className="button button-primary" type="submit">Ворид шудан</button>
          </form>
          {message && <p className="feedback feedback-error" role="alert">{message}</p>}
        </section>
        <footer className="footer"><Link href="/">Бозгашт ба феҳрист</Link><span>Сессия бо cookie-и бехатар идора мешавад</span></footer>
      </main>
    );
  }

  return (
    <>
      <div className="site-shell admin-session-toolbar">
        <Link className="brand" href="/" aria-label="MAHMADALI SECURITY ULTIMATE — саҳифаи асосӣ">
          <span className="brand-mark" aria-hidden="true">MS</span>
          <span className="brand-name">MAHMADALI <span>SECURITY ULTIMATE</span></span>
        </Link>
        <div className="admin-session-actions">
          <span className="topbar-label"><span className="status-dot" /> Админ ворид шудааст</span>
          <button className="button button-secondary" type="button" onClick={logout}>Баромадан</button>
        </div>
      </div>
      {message && <p className="site-shell feedback feedback-success" role="status">{message}</p>}
      <ContentManager />
      <VideoManager />
      <SocialLinksManager />
      <ExeUploader />
    </>
  );
}
