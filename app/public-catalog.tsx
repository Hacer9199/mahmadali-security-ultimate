"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { socialPlatforms, type SocialLink } from "./social-links";

type Category = "security" | "utility" | "office" | "media";

type Program = {
  name: string;
  version: string;
  category: Category;
  description: string;
  location: string;
};

type PublishedPost = {
  id: string;
  title: string;
  body: string;
  createdAt: string;
  image?: { id: string; name: string };
  attachment?: { id: string; name: string; size: number };
};

const programs: Program[] = [
  { name: "Microsoft Defender", version: "Windows", category: "security", description: "Муҳофизати дарунсохт барои файлҳо, шабака ва барномаҳои Windows.", location: "Windows Security" },
  { name: "7-Zip", version: "24.09", category: "utility", description: "Фишурдан ва кушодани бойгониҳои файл бо форматҳои гуногун.", location: "" },
  { name: "LibreOffice", version: "24.8", category: "office", description: "Маҷмӯи ройгони барномаҳо барои ҳуҷҷат, ҷадвал ва муаррифӣ.", location: "" },
  { name: "VLC media player", version: "3.0", category: "media", description: "Плеери мултимедиа барои навохтани бисёр форматҳои аудио ва видео.", location: "" },
  { name: "Windows Security", version: "Дарунсохт", category: "security", description: "Санҷиши ҳолати амнияти дастгоҳ ва идоракунии муҳофизати Windows.", location: "Танзимот" },
  { name: "Everything Search", version: "1.4", category: "utility", description: "Ҷустуҷӯи фаврии файлҳо аз рӯи ном дар компютер.", location: "" },
];

const categoryNames: Record<Category, string> = {
  security: "Амният",
  utility: "Воситаҳо",
  office: "Идора",
  media: "Мултимедиа",
};

export default function PublicCatalog() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [publishedPosts, setPublishedPosts] = useState<PublishedPost[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState("");
  const [socialLinks, setSocialLinks] = useState<SocialLink[]>([]);
  const [socialLinksLoading, setSocialLinksLoading] = useState(true);
  const [socialLinksError, setSocialLinksError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/posts", { cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as { posts?: PublishedPost[]; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Постҳои нашршударо хондан нашуд.");
        if (active) setPublishedPosts(result.posts ?? []);
      })
      .catch((error: unknown) => {
        if (active) setPostsError(error instanceof Error ? error.message : "Сервер дастрас нест.");
      })
      .finally(() => {
        if (active) setPostsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/social-links", { cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as { links?: SocialLink[]; error?: string };
        if (!response.ok) throw new Error(result.error ?? "Шабакаҳои иҷтимоӣ дастрас нестанд.");
        if (active) setSocialLinks(result.links ?? []);
      })
      .catch((error: unknown) => {
        if (active) setSocialLinksError(error instanceof Error ? error.message : "Сервер дастрас нест.");
      })
      .finally(() => {
        if (active) setSocialLinksLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visiblePrograms = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return programs.filter((program) => {
      const matchesQuery = `${program.name} ${program.description} ${program.location}`
        .toLocaleLowerCase()
        .includes(normalizedQuery);
      return matchesQuery && (category === "all" || program.category === category);
    });
  }, [category, query]);

  return (
    <main className="public-shell">
      <header className="public-topbar">
        <Link className="public-brand" href="/" aria-label="MAHMADALI SECURITY ULTIMATE — саҳифаи асосӣ">
          <span className="public-brand-mark" aria-hidden="true">MS</span>
          <span className="brand-name">MAHMADALI <span>SECURITY ULTIMATE</span></span>
        </Link>
        <nav className="public-nav" aria-label="Навигатсия">
          <a href="#library">Феҳрист</a>
          <a href="#posts">Постҳо</a>
          <a href="#social">Шабакаҳо</a>
          <a href="#safety">Амният</a>
          <Link className="public-admin-link" href="/admin">Панели админ <span aria-hidden="true">↗</span></Link>
        </nav>
      </header>

      <section className="public-hero">
        <div className="public-hero-copy">
          <p className="public-eyebrow">ФЕҲРИСТИ МАРКАЗОНИДА</p>
          <h1>Муҳофизати рақамии <span>боэътимод.</span></h1>
          <p>Нармафзори муфидро пайдо кунед ва маълумоти онро дар як ҷо бинед.</p>
          <a className="public-hero-button" href="#library">Дидани феҳрист <span aria-hidden="true">↓</span></a>
        </div>
        <div className="public-shield" aria-hidden="true">✓</div>
      </section>

      <section className="public-stats" aria-label="Омори феҳрист">
        <div><strong>{programs.length}</strong><span>барнома дар феҳрист</span></div>
        <div><strong>100%</strong><span>интихоб аз ҷониби шумо</span></div>
        <p><span className="public-status-dot" /> Бехатарӣ аз интихоби шумо оғоз мешавад</p>
      </section>

      <section className="public-library" id="library">
        <div className="public-section-heading">
          <div>
            <p className="public-eyebrow">ФЕҲРИСТИ НАРМАФЗОР</p>
            <h2>Ҳама чиз дар <span>як ҷо.</span></h2>
          </div>
          <p>Барномаҳои муҳимро ҷустуҷӯ ва аз рӯи гурӯҳ интихоб кунед.</p>
        </div>
        <div className="public-toolbar">
          <label className="public-search">
            <span aria-hidden="true">⌕</span>
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Ҷустуҷӯи барнома..." aria-label="Ҷустуҷӯи барнома" />
          </label>
          <label className="public-filter">Гурӯҳ:
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="all">Ҳамаи гурӯҳҳо</option>
              {Object.entries(categoryNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        </div>
        {visiblePrograms.length > 0 ? (
          <div className="public-program-grid" aria-live="polite">
            {visiblePrograms.map((program) => (
              <article className="public-program-card" key={program.name}>
                <div className="public-program-top">
                  <span className="public-program-icon" aria-hidden="true">{program.name.charAt(0)}</span>
                  <span className="public-category">{categoryNames[program.category]}</span>
                </div>
                <h3>{program.name}</h3>
                <p>{program.description}</p>
                <div className="public-program-bottom"><span>{program.location || "Ба феҳрист дастӣ илова шудааст"}</span><strong>{program.version}</strong></div>
              </article>
            ))}
          </div>
        ) : (
          <div className="public-empty" role="status">Барнома ёфт нашуд. Калимаи ҷустуҷӯ ё гурӯҳи дигарро санҷед.</div>
        )}
      </section>

      <section className="public-posts" id="posts" aria-labelledby="published-posts-title">
        <div className="public-section-heading">
          <div>
            <p className="public-eyebrow">НАШРИ АДМИН</p>
            <h2 id="published-posts-title">Хабарҳо ва <span>маълумот.</span></h2>
          </div>
          <p>Постҳои нашршуда аз сервер гирифта мешаванд ва барои ҳамаи меҳмонон дастрасанд.</p>
        </div>
        {postsLoading ? (
          <div className="public-empty" role="status">Постҳои нашршуда бор шуда истодаанд…</div>
        ) : postsError ? (
          <div className="public-empty" role="alert">{postsError}</div>
        ) : publishedPosts.length === 0 ? (
          <div className="public-empty">Ҳоло постҳои нашршуда нестанд.</div>
        ) : (
          <div className="public-post-grid">
            {publishedPosts.map((post) => (
              <article className="public-post-card" key={post.id}>
                {post.image && (
                  <Image
                    className="public-post-image"
                    src={`/api/media/${post.image.id}`}
                    alt={post.image.name}
                    width={720}
                    height={405}
                    unoptimized
                  />
                )}
                <div className="public-post-copy">
                  <p className="public-eyebrow">{new Date(post.createdAt).toLocaleDateString("tg-TJ")}</p>
                  <h3>{post.title}</h3>
                  <p>{post.body}</p>
                  {post.attachment && (
                    <a className="public-post-attachment" href={`/api/media/${post.attachment.id}`}>
                      Боргирии файл: {post.attachment.name}
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="public-social" id="social" aria-labelledby="social-title">
        <div className="public-section-heading">
          <div>
            <p className="public-eyebrow">ПАЙВАНДҲОИ МО</p>
            <h2 id="social-title">Шабакаҳои <span>иҷтимоӣ.</span></h2>
          </div>
          <p>Аз саҳифаҳои расмии мо хабар гиред ва пайгирӣ кунед.</p>
        </div>
        {socialLinksLoading ? (
          <div className="social-links-empty" role="status">Пайвандҳо бор шуда истодаанд…</div>
        ) : socialLinksError ? (
          <div className="social-links-empty" role="alert">{socialLinksError}</div>
        ) : socialLinks.length === 0 ? (
          <div className="social-links-empty">Шабакаҳои иҷтимоӣ ҳоло танзим нашудаанд.</div>
        ) : (
          <div className="public-social-grid">
            {socialLinks.map((link) => {
              const platform = socialPlatforms.find(({ id }) => id === link.id);
              if (!platform) return null;
              return (
                <article className="public-social-card" key={link.id}>
                  <span className={`social-platform-mark social-platform-mark--${platform.className}`} aria-hidden="true">{platform.mark}</span>
                  <div className="public-social-copy">
                    <h3>{platform.name}</h3>
                    <p>{link.username}</p>
                  </div>
                  <a href={link.url} target="_blank" rel="noopener noreferrer" aria-label={`${platform.name} — ${link.username}`}>
                    Кушодан <span aria-hidden="true">↗</span>
                  </a>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="public-safety" id="safety">
        <span className="public-safety-icon" aria-hidden="true">✓</span>
        <div><p className="public-eyebrow">АМНИЯТ АЗ ЭЪТИМОД ОҒОЗ МЕШАВАД</p><h2>Маълумоти худро <span>бодиққат</span> идора кунед.</h2><p>Феҳрист худкор дискҳои компютерро намесанҷад. Танҳо маълумоти интихобшуда нишон дода мешавад.</p></div>
      </section>

      <footer className="public-footer"><span>© 2026 MAHMADALI SECURITY ULTIMATE</span><span>Феҳристи нармафзори муфид</span></footer>
    </main>
  );
}
