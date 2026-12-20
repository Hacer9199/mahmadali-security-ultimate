"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

type Category = "security" | "utility" | "office" | "media";

type Program = {
  name: string;
  version: string;
  category: Category;
  description: string;
  location: string;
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
        <Link className="public-brand" href="/" aria-label="SafeShield — саҳифаи асосӣ">
          <span className="public-brand-mark" aria-hidden="true">S</span>
          <span>Safe<span>Shield</span></span>
        </Link>
        <nav className="public-nav" aria-label="Навигатсия">
          <a href="#library">Феҳрист</a>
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

      <section className="public-safety" id="safety">
        <span className="public-safety-icon" aria-hidden="true">✓</span>
        <div><p className="public-eyebrow">АМНИЯТ АЗ ЭЪТИМОД ОҒОЗ МЕШАВАД</p><h2>Маълумоти худро <span>бодиққат</span> идора кунед.</h2><p>Феҳрист худкор дискҳои компютерро намесанҷад. Танҳо маълумоти интихобшуда нишон дода мешавад.</p></div>
      </section>

      <footer className="public-footer"><span>© 2026 SafeShield</span><span>Феҳристи нармафзори муфид</span></footer>
    </main>
  );
}
