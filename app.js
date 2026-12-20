const STORAGE_KEY = 'safeshield.apps.v1';
const DB_NAME = 'safeshield.media.v1';
const STORE_NAME = 'videos';
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

const initialApps = [
  { id: 'seed-1', name: 'Microsoft Defender', version: 'Windows', category: 'security', description: 'Муҳофизати дарунсохт барои файлҳо, шабака ва барномаҳои Windows.', location: 'Windows Security' },
  { id: 'seed-2', name: '7-Zip', version: '24.09', category: 'utility', description: 'Фишурдан ва кушодани бойгониҳои файл бо форматҳои гуногун.', location: '' },
  { id: 'seed-3', name: 'LibreOffice', version: '24.8', category: 'office', description: 'Маҷмӯи ройгони барномаҳо барои ҳуҷҷат, ҷадвал ва муаррифӣ.', location: '' },
  { id: 'seed-4', name: 'VLC media player', version: '3.0', category: 'media', description: 'Плеери мултимедиа барои навохтани бисёр форматҳои аудио ва видео.', location: '' },
  { id: 'seed-5', name: 'Windows Security', version: 'Дарунсохт', category: 'security', description: 'Санҷиши ҳолати амнияти дастгоҳ ва идоракунии муҳофизати Windows.', location: 'Танзимот' },
  { id: 'seed-6', name: 'Everything Search', version: '1.4', category: 'utility', description: 'Ҷустуҷӯи фаврии файлҳо аз рӯи ном дар компютер.', location: '' }
];

const categoryNames = { security: 'Амният', utility: 'Воситаҳо', office: 'Идора', media: 'Мултимедиа', other: 'Дигар' };
const iconThemes = [
  ['#e7f7ee', '#14986c', '✳'], ['#edf3fc', '#5682bb', '▧'], ['#fff3e5', '#d29138', '▤'],
  ['#f0edfc', '#7a69bc', '▷'], ['#e5f7f5', '#278e89', '◉'], ['#fcecf1', '#c66183', '⌕']
];
let apps = loadApps();
let videos = [];
let dbPromise;
let toastTimer;
let activeObjectUrls = [];

function loadApps() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(stored) ? stored : [...initialApps];
  } catch {
    return [...initialApps];
  }
}

function persistApps() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(apps));
}

function openVideoDb() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('Браузер нигоҳдории видеоҳои маҳаллиро дастгирӣ намекунад.'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Пойгоҳи видео кушода нашуд.'));
    });
  }
  return dbPromise;
}

async function videoTransaction(mode, action) {
  const database = await openVideoDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = action(transaction.objectStore(STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Амалиёт иҷро нашуд.'));
    transaction.onabort = () => reject(transaction.error || new Error('Амалиёт бекор шуд.'));
  });
}

const getVideos = () => videoTransaction('readonly', store => store.getAll());
const saveVideo = video => videoTransaction('readwrite', store => store.put(video));
const removeVideo = id => videoTransaction('readwrite', store => store.delete(id));

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function iconFor(app, index) {
  const theme = iconThemes[index % iconThemes.length];
  const letter = app.name.trim().charAt(0).toUpperCase() || '•';
  return `<span class="app-brand-icon" style="background:${theme[0]};color:${theme[1]}">${app.isSeed ? theme[2] : escapeHtml(letter)}</span>`;
}

function renderApps() {
  const query = document.getElementById('searchInput').value.trim().toLocaleLowerCase();
  const category = document.getElementById('categoryFilter').value;
  const filtered = apps.filter(app => {
    const matchesText = `${app.name} ${app.description} ${app.location || ''} ${app.version || ''}`.toLocaleLowerCase().includes(query);
    return matchesText && (category === 'all' || app.category === category);
  });
  document.getElementById('appCount').textContent = apps.length;
  document.getElementById('appGrid').innerHTML = filtered.map((app, index) => `
    <article class="app-card">
      <div class="app-card-top">${iconFor(app, index)}<span class="app-badge">${escapeHtml(categoryNames[app.category] || categoryNames.other)}</span></div>
      <h3>${escapeHtml(app.name)}</h3>
      <p>${escapeHtml(app.description)}</p>
      <div class="app-card-bottom"><span class="app-location">${escapeHtml(app.location || 'Ба феҳрист дастӣ илова шудааст')}</span><span class="app-version">${escapeHtml(app.version || '—')}</span></div>
    </article>`).join('');
  document.getElementById('appEmpty').hidden = filtered.length !== 0;
  renderAdminItems();
}

function releaseVideoUrls() {
  activeObjectUrls.forEach(url => URL.revokeObjectURL(url));
  activeObjectUrls = [];
}

function renderVideos() {
  releaseVideoUrls();
  const grid = document.getElementById('videoGrid');
  document.getElementById('videoCount').textContent = videos.length;
  document.getElementById('videoEmpty').hidden = videos.length > 0;
  grid.innerHTML = videos.map(video => {
    const url = URL.createObjectURL(video.blob);
    activeObjectUrls.push(url);
    const size = `${Math.max(1, Math.round(video.size / (1024 * 1024)))} МБ`;
    return `<article class="video-card"><video controls preload="metadata" src="${url}" aria-label="${escapeHtml(video.title)}"></video><div class="video-card-info"><h3>${escapeHtml(video.title)}</h3><small>${escapeHtml(video.type || 'Видео')} · ${size}</small></div></article>`;
  }).join('');
}

function renderAdminItems() {
  const container = document.getElementById('adminItems');
  const count = apps.length + videos.length;
  document.getElementById('adminItemCount').textContent = `${count} адад`;
  const appRows = apps.map(app => `<div class="admin-item"><span class="admin-item-icon">⌘</span><span class="admin-item-copy"><strong>${escapeHtml(app.name)}</strong><small>Барнома · ${escapeHtml(categoryNames[app.category] || categoryNames.other)}</small></span><button class="delete-button" type="button" data-type="app" data-id="${escapeHtml(app.id)}">Нест кардан</button></div>`);
  const videoRows = videos.map(video => `<div class="admin-item"><span class="admin-item-icon">▷</span><span class="admin-item-copy"><strong>${escapeHtml(video.title)}</strong><small>Видео · ${Math.max(1, Math.round(video.size / (1024 * 1024)))} МБ</small></span><button class="delete-button" type="button" data-type="video" data-id="${escapeHtml(video.id)}">Нест кардан</button></div>`);
  container.innerHTML = [...appRows, ...videoRows].join('') || '<div class="admin-empty">Ҳоло чизе нест.</div>';
}

function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

function toggleAdmin(forceOpen) {
  const panel = document.getElementById('adminPanel');
  const toggle = document.getElementById('adminToggle');
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : panel.hidden;
  panel.hidden = !shouldOpen;
  toggle.setAttribute('aria-expanded', String(shouldOpen));
  if (shouldOpen) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

document.getElementById('searchInput').addEventListener('input', renderApps);
document.getElementById('categoryFilter').addEventListener('change', renderApps);
document.getElementById('adminToggle').addEventListener('click', () => toggleAdmin());
document.getElementById('adminClose').addEventListener('click', () => toggleAdmin(false));
document.getElementById('videoFile').addEventListener('change', event => {
  const file = event.target.files[0];
  document.getElementById('selectedFileName').textContent = file ? file.name : 'Файл интихоб нашудааст';
});

document.getElementById('appForm').addEventListener('submit', event => {
  event.preventDefault();
  const formData = new FormData(event.currentTarget);
  const name = String(formData.get('name') || '').trim();
  const description = String(formData.get('description') || '').trim();
  if (!name || !description) return;
  apps.unshift({
    id: `app-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
    name,
    version: String(formData.get('version') || '').trim(),
    category: String(formData.get('category') || 'other'),
    description,
    location: String(formData.get('location') || '').trim()
  });
  persistApps();
  event.currentTarget.reset();
  renderApps();
  showToast('Барнома ба феҳрист илова шуд.');
});

document.getElementById('videoForm').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const file = form.elements.video.files[0];
  const title = form.elements.title.value.trim();
  if (!file || !title) return;
  if (!file.type.startsWith('video/')) {
    showToast('Лутфан файли видео интихоб кунед.');
    return;
  }
  if (file.size > MAX_VIDEO_BYTES) {
    showToast('Андозаи видео аз маҳдудияти 100 МБ зиёд аст.');
    return;
  }
  try {
    await saveVideo({ id: `video-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`, title, type: file.type, size: file.size, blob: file, addedAt: new Date().toISOString() });
    videos = await getVideos();
    form.reset();
    document.getElementById('selectedFileName').textContent = 'Файл интихоб нашудааст';
    renderVideos();
    renderAdminItems();
    showToast('Видео дар ин браузер нигоҳ дошта шуд.');
  } catch (error) {
    showToast(error.message || 'Видео нигоҳ дошта нашуд.');
  }
});

document.getElementById('adminItems').addEventListener('click', async event => {
  const button = event.target.closest('[data-type][data-id]');
  if (!button) return;
  if (button.dataset.type === 'app') {
    apps = apps.filter(app => app.id !== button.dataset.id);
    persistApps();
    renderApps();
    showToast('Барнома аз феҳрист хориҷ шуд.');
    return;
  }
  try {
    await removeVideo(button.dataset.id);
    videos = videos.filter(video => video.id !== button.dataset.id);
    renderVideos();
    renderAdminItems();
    showToast('Видео аз браузер нест карда шуд.');
  } catch (error) {
    showToast(error.message || 'Видео нест карда нашуд.');
  }
});

(async function initialize() {
  renderApps();
  try {
    videos = await getVideos();
    renderVideos();
    renderAdminItems();
  } catch (error) {
    document.getElementById('videoEmpty').hidden = false;
    document.getElementById('videoEmpty').querySelector('h3').textContent = 'Нигоҳдории видео дастгирӣ намешавад';
    document.getElementById('videoEmpty').querySelector('p').textContent = error.message;
  }
})();
