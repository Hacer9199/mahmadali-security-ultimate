const programs = [
  { name: "Microsoft Defender", version: "Windows", category: "security", description: "Муҳофизати дарунсохт барои файлҳо, шабака ва барномаҳои Windows.", location: "Windows Security" },
  { name: "7-Zip", version: "24.09", category: "utility", description: "Фишурдан ва кушодани бойгониҳои файл бо форматҳои гуногун.", location: "" },
  { name: "LibreOffice", version: "24.8", category: "office", description: "Маҷмӯи ройгони барномаҳо барои ҳуҷҷат, ҷадвал ва муаррифӣ.", location: "" },
  { name: "VLC media player", version: "3.0", category: "media", description: "Плеери мултимедиа барои навохтани бисёр форматҳои аудио ва видео.", location: "" },
  { name: "Windows Security", version: "Дарунсохт", category: "security", description: "Санҷиши ҳолати амнияти дастгоҳ ва идоракунии муҳофизати Windows.", location: "Танзимот" },
  { name: "Everything Search", version: "1.4", category: "utility", description: "Ҷустуҷӯи фаврии файлҳо аз рӯи ном дар компютер.", location: "" },
];

const categoryNames = { security: "Амният", utility: "Воситаҳо", office: "Идора", media: "Мултимедиа", other: "Дигар" };
const socialPlatforms = {
  tiktok: { name: "TikTok", mark: "♪", className: "tiktok" },
  instagram: { name: "Instagram", mark: "◎", className: "instagram" },
  telegram: { name: "Telegram", mark: "➤", className: "telegram" },
  whatsapp: { name: "WhatsApp", mark: "◔", className: "whatsapp" },
  twitch: { name: "Twitch", mark: "T", className: "twitch" },
};

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function renderPrograms() {
  const query = document.getElementById("search-input").value.trim().toLocaleLowerCase();
  const category = document.getElementById("category-filter").value;
  const filtered = programs.filter((program) => {
    const text = `${program.name} ${program.description} ${program.location} ${program.version}`.toLocaleLowerCase();
    return text.includes(query) && (category === "all" || category === program.category);
  });

  document.getElementById("program-count").textContent = String(programs.length);
  document.getElementById("program-grid").innerHTML = filtered.map((program) => `
    <article class="home-program-card">
      <div class="home-program-top"><span class="home-program-icon" aria-hidden="true">${escapeHtml(program.name.charAt(0))}</span><span class="home-category">${escapeHtml(categoryNames[program.category])}</span></div>
      <h3>${escapeHtml(program.name)}</h3>
      <p>${escapeHtml(program.description)}</p>
      <div class="home-program-bottom"><span>${escapeHtml(program.location || "Ба феҳрист дастӣ илова шудааст")}</span><strong>${escapeHtml(program.version)}</strong></div>
    </article>`).join("");
  document.getElementById("program-empty").hidden = filtered.length > 0;
}

function setStatus(element, message, isError = false) {
  element.textContent = message;
  element.hidden = false;
  element.classList.toggle("is-error", isError);
}

async function loadPosts() {
  const status = document.getElementById("posts-status");
  const grid = document.getElementById("posts-grid");
  try {
    const response = await fetch("/api/posts", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Постҳои нашршударо хондан нашуд.");
    const posts = Array.isArray(result.posts) ? result.posts : [];
    posts.sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt));
    status.hidden = posts.length > 0;
    if (!posts.length) {
      setStatus(status, "Ҳоло постҳои нашршуда нестанд.");
      return;
    }

    grid.innerHTML = posts.map((post) => {
      const image = post.image && post.image.id
        ? `<img class="home-post-image" src="/api/media/${encodeURIComponent(post.image.id)}" alt="${escapeHtml(post.image.name || post.title)}" loading="lazy">`
        : "";
      const attachment = post.attachment && post.attachment.id
        ? `<a class="home-post-attachment" href="/api/media/${encodeURIComponent(post.attachment.id)}">Боргирии файл: ${escapeHtml(post.attachment.name)}</a>`
        : "";
      const date = post.createdAt && Number.isFinite(Date.parse(post.createdAt))
        ? new Intl.DateTimeFormat("tg-TJ", { dateStyle: "medium" }).format(new Date(post.createdAt))
        : "";
      return `<article class="home-post-card">${image}<div class="home-post-copy"><p class="home-eyebrow">${escapeHtml(date)}</p><h3>${escapeHtml(post.title)}</h3><p>${escapeHtml(post.body)}</p>${attachment}</div></article>`;
    }).join("");
  } catch (error) {
    setStatus(status, error instanceof Error ? error.message : "Сервер дастрас нест.", true);
  }
}

async function loadVideos() {
  const status = document.getElementById("videos-status");
  const grid = document.getElementById("videos-grid");
  try {
    const response = await fetch("/api/videos", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Видеоҳои нашршударо хондан нашуд.");
    const videos = Array.isArray(result.videos) ? result.videos : [];
    videos.sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt));
    const latestVideos = videos.slice(0, 3);
    status.hidden = latestVideos.length > 0;
    if (!latestVideos.length) {
      setStatus(status, "Ҳоло видеои нашршуда нест.");
      return;
    }

    grid.innerHTML = latestVideos.map((video) => {
      const id = encodeURIComponent(video.id);
      const poster = video.thumbnail?.id ? ` poster="/api/videos/${id}/thumbnail"` : "";
      const date = video.createdAt && Number.isFinite(Date.parse(video.createdAt))
        ? new Intl.DateTimeFormat("tg-TJ", { dateStyle: "medium" }).format(new Date(video.createdAt))
        : "";
      return `<article class="home-video-card"><video controls preload="metadata" playsinline${poster}><source src="/api/videos/${id}/media" type="${escapeHtml(video.file.mimeType)}">Браузери шумо видеоро дастгирӣ намекунад.</video><div class="home-video-copy"><p class="home-eyebrow">${escapeHtml(date)}</p><h3>${escapeHtml(video.title)}</h3><p>${escapeHtml(video.description || "")}</p></div></article>`;
    }).join("");
  } catch (error) {
    setStatus(status, error instanceof Error ? error.message : "Сервер дастрас нест.", true);
  }
}

async function loadSocialLinks() {
  const status = document.getElementById("social-status");
  const grid = document.getElementById("social-grid");
  try {
    const response = await fetch("/api/social-links", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Шабакаҳои иҷтимоӣ дастрас нестанд.");
    const links = Array.isArray(result.links) ? result.links : [];
    const cards = links.filter((link) => socialPlatforms[link.id] && link.username && link.url);
    status.hidden = cards.length > 0;
    if (!cards.length) {
      setStatus(status, "Шабакаҳои иҷтимоӣ ҳоло танзим нашудаанд.");
      return;
    }

    grid.innerHTML = cards.map((link) => {
      const platform = socialPlatforms[link.id];
      return `<article class="home-social-card"><span class="home-social-mark home-social-mark--${platform.className}" aria-hidden="true">${platform.mark}</span><div><h3>${platform.name}</h3><p>${escapeHtml(link.username)}</p></div><a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">Кушодан <span aria-hidden="true">↗</span></a></article>`;
    }).join("");
  } catch (error) {
    setStatus(status, error instanceof Error ? error.message : "Сервер дастрас нест.", true);
  }
}

document.getElementById("search-input").addEventListener("input", renderPrograms);
document.getElementById("category-filter").addEventListener("change", renderPrograms);
renderPrograms();
loadPosts();
loadVideos();
loadSocialLinks();
