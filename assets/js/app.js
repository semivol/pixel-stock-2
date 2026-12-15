const EXPLORE_PAGE_LIMIT = 70;
const NEW_PHOTOS_LIMIT = 50;

function generateExploreSeed() {
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    const buf = new Uint32Array(2);
    window.crypto.getRandomValues(buf);
    return `${buf[0].toString(36)}${buf[1].toString(36)}`;
  }
  return `${Math.floor(Math.random() * 2147483647).toString(36)}${Date.now().toString(36)}`;
}

let photos = [];
let currentUser = null;
let unreadMessages = 0;
let unreadNotifications = 0;
let notifications = [];
let notificationsLoaded = false;
let activeCategory = "Tümü";
let query = "";
let galleryMode = "explore";
let exploreSeed = generateExploreSeed();
let currentPage = 1;
let totalPages = 1;
let totalPhotos = 0;
let photosLoadToken = 0;
let selectedAvatar = "";
let selectedBanner = "";
let selectedAvatarOriginal = "";
let selectedBannerOriginal = "";
let uploadImageData = "";
const grid = document.querySelector("#galleryGrid");
const paginationBar = document.querySelector("#paginationBar");
const toast = document.querySelector("#toast");

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "İşlem gerçekleştirilemedi.");
  return data;
}

function openModal(id) {
  const modal = document.querySelector(`#${id}`);
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

function closeModal(id) {
  const modal = document.querySelector(`#${id}`);
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  if (!document.querySelector(".modal.open")) {
    document.body.style.overflow = "";
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
}

function formatDate(timestamp) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return `${String(date.getDate()).padStart(2,"0")}.${String(date.getMonth()+1).padStart(2,"0")}.${date.getFullYear()}`;
}

function formatRelativeTime(timestamp) {
  if (!timestamp) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "Az önce";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} sa önce`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} gün önce`;
  return formatDate(timestamp);
}

function normalizeTurkishText(value) {
  return String(value || "")
    .trim()
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLocaleLowerCase("tr");
}

function normalizeTurkishAscii(value) {
  return normalizeTurkishText(value)
    .replace(/ı/g, "i")
    .replace(/ş/g, "s")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c");
}

function matchesPhotoCategory(photo, category) {
  const target = normalizeTurkishText(category);
  if (!target || target === "tümü" || target === "tumu" || target === "all") return true;
  const targetAscii = normalizeTurkishAscii(category);
  const photoCat = normalizeTurkishText(photo.category);
  const photoCatAscii = normalizeTurkishAscii(photo.category);
  const tagsRaw = Array.isArray(photo.tags) ? photo.tags.join(" ") : String(photo.tags || "");
  const tagsText = normalizeTurkishText(tagsRaw);
  const tagsAscii = normalizeTurkishAscii(tagsRaw);
  return (
    photoCat.includes(target) ||
    photoCatAscii.includes(targetAscii) ||
    tagsText.includes(target) ||
    tagsAscii.includes(targetAscii)
  );
}

async function loadPhotos() {
  if (galleryMode === "upload") return;
  const token = ++photosLoadToken;
  const params = new URLSearchParams();
  if (galleryMode === "new") {
    params.set("page", "1");
    params.set("limit", String(NEW_PHOTOS_LIMIT));
  } else {
    params.set("page", String(currentPage));
    params.set("limit", String(EXPLORE_PAGE_LIMIT));
    params.set("seed", exploreSeed);
    if (activeCategory && activeCategory !== "Tümü") {
      params.set("category", activeCategory);
    }
    if (query.trim()) {
      params.set("q", query.trim());
    }
  }
  const data = await api(`/api/photos?${params.toString()}`);
  if (token !== photosLoadToken) return;
  if (Array.isArray(data)) {
    photos = data;
    totalPhotos = data.length;
    totalPages = 1;
    currentPage = 1;
  } else {
    photos = Array.isArray(data.photos) ? data.photos : [];
    totalPhotos = Number.isFinite(Number(data.total)) ? Number(data.total) : photos.length;
    totalPages = Math.max(1, Number(data.totalPages) || 1);
    currentPage = Math.min(Math.max(1, Number(data.page) || 1), totalPages);
  }
  renderGallery();
  renderPagination();
}

function buildPaginationPages(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages = [1];
  let start = Math.max(2, current - 1);
  let end = Math.min(total - 1, current + 1);
  if (current <= 3) {
    start = 2;
    end = 4;
  } else if (current >= total - 2) {
    start = total - 3;
    end = total - 1;
  }
  if (start > 2) pages.push("...");
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  if (end < total - 1) pages.push("...");
  pages.push(total);
  return pages;
}

function renderPagination() {
  if (!paginationBar) return;
  if (galleryMode !== "explore" || totalPhotos === 0) {
    paginationBar.classList.add("hidden");
    paginationBar.innerHTML = "";
    return;
  }
  paginationBar.classList.remove("hidden");
  const pageItems = buildPaginationPages(currentPage, totalPages);
  const pagesHtml = pageItems.map(item => {
    if (item === "...") {
      return `<span class="pagination-ellipsis" aria-hidden="true">…</span>`;
    }
    const isActive = item === currentPage;
    return `<button class="pagination-btn${isActive ? " active" : ""}" type="button" data-page="${item}"${isActive ? ' aria-current="page"' : ""}>${item}</button>`;
  }).join("");
  paginationBar.innerHTML = `
    <button class="pagination-btn pagination-nav" type="button" data-page="${currentPage - 1}"${currentPage <= 1 ? " disabled" : ""}>← Önceki</button>
    <div class="pagination-pages">${pagesHtml}</div>
    <button class="pagination-btn pagination-nav" type="button" data-page="${currentPage + 1}"${currentPage >= totalPages ? " disabled" : ""}>Sonraki →</button>
  `;
}

function scrollToGalleryTop() {
  const galleryEl = document.querySelector("#gallery");
  if (!galleryEl) return;
  const topbarHeight = document.querySelector(".topbar")?.offsetHeight || 76;
  const targetTop = Math.max(0, galleryEl.getBoundingClientRect().top + window.scrollY - topbarHeight - 12);
  window.scrollTo({ top: targetTop, behavior: "smooth" });
}

if (paginationBar) {
  paginationBar.addEventListener("click", event => {
    const button = event.target.closest("button[data-page]");
    if (!button || button.disabled) return;
    const targetPage = Number(button.dataset.page);
    if (!Number.isInteger(targetPage) || targetPage < 1 || targetPage > totalPages || targetPage === currentPage) return;
    currentPage = targetPage;
    scrollToGalleryTop();
    loadPhotos().catch(() => {});
  });
}

function renderCardAuthor(photo) {
  const username = photo.ownerUsername || "";
  const label = username ? `@${username}` : (photo.ownerName || "");
  if (!label) return "";
  const initial = escapeHtml(String(photo.ownerName || username || "?").trim().charAt(0).toUpperCase());
  const avatarHtml = `<span class="card-author-avatar">${
    photo.ownerAvatar
      ? `<img src="${escapeHtml(photo.ownerAvatar)}" alt="" loading="lazy" decoding="async" />`
      : initial
  }</span>`;
  const href = photo.ownerProfileUrl || (username ? `/profile.html?u=${encodeURIComponent(username)}` : "");
  if (href) {
    return `<a class="card-author" href="${escapeHtml(href)}">${avatarHtml}<span>${escapeHtml(label)}</span></a>`;
  }
  return `<span class="card-author is-static">${avatarHtml}<span>${escapeHtml(label)}</span></span>`;
}

function renderGallery() {
  let items = photos;
  if (galleryMode === "new") {
    items = [...photos].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, NEW_PHOTOS_LIMIT);
  }
  grid.innerHTML = items.length ? items.map(photo => `
    <article class="card" data-id="${photo.id}" tabindex="0">
      <img src="${escapeHtml(photo.thumbUrl || photo.image)}" alt="${escapeHtml(photo.title)}" loading="lazy" decoding="async" />
      <div class="card-overlay">
        <div class="card-meta"><p>${escapeHtml(photo.category)}</p><h3>${escapeHtml(photo.title)}</h3><time>${formatDate(photo.createdAt)}</time>${renderCardAuthor(photo)}</div>
        <button class="favorite ${photo.liked ? "selected" : ""}" type="button" aria-label="Favorilere ekle" aria-pressed="${Boolean(photo.liked)}">
          <svg viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"/></svg>
        </button>
      </div>
    </article>`).join("") : `<p class="empty-state" style="column-span:all">Henüz yayınlanmış görsel bulunmuyor.</p>`;
}

async function refreshSession() {
  try {
    const data = await api("/api/session");
    if (data.user || !currentUser) {
      currentUser = data.user;
      unreadMessages = Number(data.unreadMessages) || 0;
      unreadNotifications = Number(data.unreadNotifications) || 0;
    }
  } catch {
    if (!currentUser) {
      currentUser = null;
      unreadMessages = 0;
      unreadNotifications = 0;
    }
  }
  renderAccount();
}

function updateNotificationBadge() {
  const button = document.querySelector("#notificationButton");
  if (!button) return;
  let badge = button.querySelector(".notif-badge");
  if (unreadNotifications > 0) {
    const label = unreadNotifications > 99 ? "99+" : String(unreadNotifications);
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "notif-badge";
      button.appendChild(badge);
    }
    badge.textContent = label;
    badge.setAttribute("aria-label", `${unreadNotifications} okunmamış bildirim`);
  } else if (badge) {
    badge.remove();
  }
  const markAllBtn = document.querySelector("#markAllNotificationsRead");
  if (markAllBtn) {
    markAllBtn.classList.toggle("hidden", unreadNotifications === 0);
  }
  const clearAllBtn = document.querySelector("#clearAllNotifications");
  if (clearAllBtn) {
    clearAllBtn.classList.toggle("hidden", !notifications.length);
  }
}

function renderNotificationMessage(notif) {
  const actorLabel = notif.actorIsAdmin
    ? "Pixel Stock"
    : (notif.actorUsername ? `@${notif.actorUsername}` : (notif.actorName || "Bir kullanıcı"));
  const safeActor = `<strong>${escapeHtml(actorLabel)}</strong>`;
  if (notif.type === "new_photo") {
    const titlePart = notif.photoTitle ? ` "<span>${escapeHtml(notif.photoTitle)}</span>"` : "";
    return `${safeActor} yeni bir fotoğraf paylaştı:${titlePart}`;
  }
  if (notif.type === "like") {
    const titlePart = notif.photoTitle ? ` "${escapeHtml(notif.photoTitle)}"` : "";
    return `${safeActor}${titlePart} fotoğrafınızı beğendi`;
  }
  if (notif.type === "photo_comment") {
    const titlePart = notif.photoTitle ? ` "${escapeHtml(notif.photoTitle)}"` : "";
    return `${safeActor}${titlePart} fotoğrafınıza yorum yaptı`;
  }
  if (notif.type === "comment_reply") {
    const titlePart = notif.photoTitle ? ` "${escapeHtml(notif.photoTitle)}"` : "";
    return `${safeActor}${titlePart} fotoğrafındaki yorumunuza yanıt verdi`;
  }
  if (notif.type === "comment") {
    const titlePart = notif.photoTitle ? ` "${escapeHtml(notif.photoTitle)}"` : " bir";
    return `${safeActor}${titlePart} fotoğrafına yorum yaptı`;
  }
  if (notif.type === "message") {
    return `${safeActor} size yeni bir mesaj gönderdi`;
  }
  return `${safeActor} yeni bir bildirim gönderdi`;
}

function renderNotificationsList() {
  const listEl = document.querySelector("#notificationList");
  if (!listEl) return;
  updateNotificationBadge();
  if (!notificationsLoaded) {
    listEl.innerHTML = `<p class="notification-empty">Yükleniyor...</p>`;
    return;
  }
  if (!notifications.length) {
    listEl.innerHTML = `<p class="notification-empty">Henüz bildiriminiz yok.</p>`;
    return;
  }
  listEl.innerHTML = notifications.map(notif => {
    const initial = escapeHtml(String(notif.actorName || notif.actorUsername || "?").trim().charAt(0).toUpperCase());
    const avatarHtml = notif.actorAvatar
      ? `<img src="${escapeHtml(notif.actorAvatar)}" alt="" loading="lazy" decoding="async" />`
      : initial;
    const previewHtml = notif.preview
      ? `<span class="notif-preview">${escapeHtml(notif.preview)}</span>`
      : "";
    const thumbHtml = notif.photoThumb
      ? `<img class="notif-thumb" src="${escapeHtml(notif.photoThumb)}" alt="" loading="lazy" decoding="async" />`
      : "";
    const dotHtml = !notif.read ? `<span class="notif-unread-dot" aria-label="Okunmamış"></span>` : "";
    return `
      <div class="notification-item ${notif.read ? "" : "unread"}">
        <button class="notification-main" type="button" data-notif-id="${escapeHtml(notif.id)}">
          <span class="notif-avatar ${notif.actorIsAdmin ? "is-admin-avatar" : ""}">${avatarHtml}</span>
          <span class="notif-body">
            <p class="notif-text">${renderNotificationMessage(notif)}</p>
            ${previewHtml}
            <span class="notif-time">${escapeHtml(formatRelativeTime(notif.createdAt))}</span>
          </span>
          ${thumbHtml || dotHtml ? `<span class="notif-right">${thumbHtml}${dotHtml}</span>` : ""}
        </button>
        <button class="notif-delete-btn" type="button" data-notif-delete="${escapeHtml(notif.id)}" aria-label="Bildirimi sil" title="Bildirimi sil">×</button>
      </div>`;
  }).join("");
}

async function loadNotifications() {
  if (!currentUser) return;
  try {
    const data = await api("/api/notifications");
    notifications = Array.isArray(data.notifications) ? data.notifications : [];
    unreadNotifications = Number(data.unreadNotifications) || 0;
    notificationsLoaded = true;
    renderNotificationsList();
  } catch {
    notificationsLoaded = true;
    renderNotificationsList();
  }
}

async function markNotificationRead(id) {
  const target = notifications.find(item => item.id === id);
  if (target && !target.read) {
    target.read = true;
    unreadNotifications = Math.max(0, unreadNotifications - 1);
    renderNotificationsList();
  }
  try {
    const data = await api("/api/notifications/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
    unreadNotifications = Number(data.unreadNotifications) || 0;
    updateNotificationBadge();
  } catch {}
}

async function markAllNotificationsRead() {
  notifications.forEach(item => { item.read = true; });
  unreadNotifications = 0;
  renderNotificationsList();
  try {
    const data = await api("/api/notifications/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true })
    });
    unreadNotifications = Number(data.unreadNotifications) || 0;
    updateNotificationBadge();
  } catch {}
}

async function deleteNotification(id) {
  const target = notifications.find(item => item.id === id);
  notifications = notifications.filter(item => item.id !== id);
  if (target && !target.read) {
    unreadNotifications = Math.max(0, unreadNotifications - 1);
  }
  renderNotificationsList();
  try {
    const data = await api(`/api/notifications/${encodeURIComponent(id)}`, { method: "DELETE" });
    unreadNotifications = Number(data.unreadNotifications) || 0;
    updateNotificationBadge();
  } catch {
    void loadNotifications();
  }
}

async function clearAllNotifications() {
  notifications = [];
  unreadNotifications = 0;
  renderNotificationsList();
  try {
    const data = await api("/api/notifications", { method: "DELETE" });
    unreadNotifications = Number(data.unreadNotifications) || 0;
    updateNotificationBadge();
  } catch {
    void loadNotifications();
  }
}

function closeHeaderDropdowns() {
  document.querySelector("#profileDropdown")?.classList.remove("open");
  const notifDropdown = document.querySelector("#notificationDropdown");
  if (notifDropdown) notifDropdown.classList.remove("open");
  document.querySelector("#notificationButton")?.setAttribute("aria-expanded", "false");
}

async function openNotificationTarget(notif) {
  if (!notif) return;
  if (!notif.read) {
    void markNotificationRead(notif.id);
  }
  closeHeaderDropdowns();
  if (notif.type === "message") {
    const peerParam = notif.actorId ? `?peer=${encodeURIComponent(notif.actorId)}` : "";
    window.location.href = `/messages.html${peerParam}`;
    return;
  }
  if ((notif.type === "new_photo" || notif.type === "comment" || notif.type === "photo_comment" || notif.type === "comment_reply" || notif.type === "like") && notif.photoId) {
    try {
      const freshPhoto = await api(`/api/photos/${encodeURIComponent(notif.photoId)}`);
      const existingIndex = photos.findIndex(item => item.id === freshPhoto.id);
      if (existingIndex >= 0) photos[existingIndex] = freshPhoto;
      window.PixelPhotoModal.open(freshPhoto, {
        showToast,
        canEdit: Boolean(currentUser && freshPhoto.ownerId === currentUser.id),
        onAuthRequired: () => {
          if (!currentUser) openModal("authModal");
        },
        onUpdate: updated => {
          syncCardLikeState(updated);
          renderGallery();
        }
      });
    } catch (error) {
      showToast(error.message || "Görsel açılamadı.");
    }
    return;
  }
  if (notif.actorProfileUrl) {
    window.location.href = notif.actorProfileUrl;
  }
}

function syncMobileUploadFab() {
  const fab = document.querySelector("#mobileUploadFab");
  if (!fab) return;
  fab.classList.toggle("hidden", !currentUser || galleryMode === "upload");
}

function renderAccount() {
  syncMobileUploadFab();
  const area = document.querySelector("#accountArea");
  if (!currentUser) {
    notifications = [];
    notificationsLoaded = false;
    area.innerHTML = `<button class="login-button" type="button" data-open-auth="login">Giriş Yap</button><button class="signup-button" type="button" data-open-auth="signup">Kayıt Ol</button>`;
    bindAuthButtons();
    return;
  }
  const initial = escapeHtml(String(currentUser.name || currentUser.username || "?").trim().charAt(0).toUpperCase());
  const badgeHtml = unreadMessages > 0 ? `<span class="nav-badge" aria-label="${unreadMessages} okunmamış mesaj">${unreadMessages}</span>` : "";
  const notifBadgeHtml = unreadNotifications > 0
    ? `<span class="notif-badge" aria-label="${unreadNotifications} okunmamış bildirim">${unreadNotifications > 99 ? "99+" : unreadNotifications}</span>`
    : "";
  area.innerHTML = `
    <div class="notification-menu-wrap">
      <button class="icon-button notification-button" type="button" id="notificationButton" aria-label="Bildirimler" aria-expanded="false" title="Bildirimler">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
        ${notifBadgeHtml}
      </button>
      <div class="notification-dropdown" id="notificationDropdown" role="region" aria-label="Bildirimler">
        <div class="notification-dropdown-header">
          <strong>Bildirimler</strong>
          <div class="notif-header-actions">
            <button type="button" class="notif-mark-all ${unreadNotifications === 0 ? "hidden" : ""}" id="markAllNotificationsRead">Okundu</button>
            <button type="button" class="notif-clear-all ${notifications.length === 0 ? "hidden" : ""}" id="clearAllNotifications">Tümünü sil</button>
          </div>
        </div>
        <div class="notification-list" id="notificationList"></div>
      </div>
    </div>
    <div class="profile-menu-wrap">
      <button class="avatar" type="button" id="profileMenuButton" aria-label="Profil">${currentUser.avatar ? `<img src="${currentUser.avatar}" alt="" decoding="async" />` : `<span>${initial}</span>`}</button>
      <div class="profile-dropdown" id="profileDropdown">
        <a href="/profile.html?u=${encodeURIComponent(currentUser.username)}">Profilim</a>
        <a href="/profile.html?u=${encodeURIComponent(currentUser.username)}&tab=account">Hesabım</a>
        <a class="dropdown-messages-link" href="/messages.html"><span>Mesajlarım</span>${badgeHtml}</a>
        <button type="button" id="dropdownLogout">Çıkış Yap</button>
      </div>
    </div>`;
  const notifButton = document.querySelector("#notificationButton");
  const notifDropdown = document.querySelector("#notificationDropdown");
  notifButton.addEventListener("click", event => {
    event.stopPropagation();
    const willOpen = !notifDropdown.classList.contains("open");
    document.querySelector("#profileDropdown")?.classList.remove("open");
    notifDropdown.classList.toggle("open", willOpen);
    notifButton.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) {
      renderNotificationsList();
      void loadNotifications();
    }
  });
  notifDropdown.addEventListener("click", event => {
    event.stopPropagation();
    if (event.target.closest("#markAllNotificationsRead")) {
      void markAllNotificationsRead();
      return;
    }
    if (event.target.closest("#clearAllNotifications")) {
      void clearAllNotifications();
      return;
    }
    const deleteBtn = event.target.closest("[data-notif-delete]");
    if (deleteBtn) {
      void deleteNotification(deleteBtn.dataset.notifDelete);
      return;
    }
    const item = event.target.closest("[data-notif-id]");
    if (!item) return;
    const notif = notifications.find(entry => entry.id === item.dataset.notifId);
    void openNotificationTarget(notif);
  });
  document.querySelector("#profileMenuButton").addEventListener("click", event => {
    event.stopPropagation();
    notifDropdown.classList.remove("open");
    notifButton.setAttribute("aria-expanded", "false");
    document.querySelector("#profileDropdown").classList.toggle("open");
  });
  document.querySelector("#dropdownLogout").addEventListener("click", async () => {
    await api("/api/auth/logout", { method:"POST" });
    window.location.reload();
  });
}

document.addEventListener("click", () => closeHeaderDropdowns());

function bindAuthButtons() {
  document.querySelectorAll("[data-open-auth]").forEach(button => button.addEventListener("click", () => {
    setAuthTab(button.dataset.openAuth);
    openModal("authModal");
  }));
}

function setAuthTab(tab) {
  document.querySelectorAll("[data-auth-tab]").forEach(button => button.classList.toggle("active", button.dataset.authTab === tab));
  document.querySelector("#loginForm").classList.toggle("hidden", tab !== "login");
  document.querySelector("#signupForm").classList.toggle("hidden", tab !== "signup");
  document.querySelector("#loginError").textContent = "";
  document.querySelector("#signupError").textContent = "";
}

bindAuthButtons();
document.querySelectorAll("[data-auth-tab]").forEach(button => button.addEventListener("click", () => setAuthTab(button.dataset.authTab)));

document.querySelector("#loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const errorEl = document.querySelector("#loginError");
  errorEl.textContent = "";
  const body = Object.fromEntries(new FormData(event.currentTarget));
  const loginValue = String(body.login || "").trim();
  const adminWindow = loginValue.toLowerCase() === "admin" ? window.open("about:blank", "_blank") : null;
  try {
    const data = await api("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (data.bot) {
      closeModal("authModal");
      window.location.href = data.redirect || "/bot-panel.html";
      return;
    }
    if (data.admin) {
      closeModal("authModal");
      if (adminWindow) {
        adminWindow.location.href = "/admin.html";
      } else {
        const opened = window.open("/admin.html", "_blank");
        if (!opened) window.location.href = "/admin.html";
      }
      return;
    }
    currentUser = data.user;
    unreadMessages = Number(data.unreadMessages) || 0;
    unreadNotifications = Number(data.unreadNotifications) || 0;
    notifications = [];
    notificationsLoaded = false;
    renderAccount();
    syncUploadNotice();
    closeModal("authModal");
    showToast("Giriş başarılı");
    loadPhotos().catch(() => {});
  } catch (error) {
    if (adminWindow && !adminWindow.closed) adminWindow.close();
    errorEl.textContent = error.message;
  }
});

document.querySelector("#signupForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const errorEl = document.querySelector("#signupError");
  errorEl.textContent = "";
  try {
    const data = await api("/api/auth/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    form?.reset();
    setAuthTab("login");
    showToast(data.message || "Kayıt başvurunuz alındı");
  } catch (error) {
    errorEl.textContent = error.message;
  }
});

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

document.querySelector("#profileForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const body = Object.fromEntries(new FormData(form));
  delete body.avatar;
  delete body.banner;
  if (selectedAvatar) {
    body.avatar = selectedAvatar;
    if (selectedAvatarOriginal) body.avatarOriginal = selectedAvatarOriginal;
  }
  if (selectedBanner) {
    body.banner = selectedBanner;
    if (selectedBannerOriginal) body.bannerOriginal = selectedBannerOriginal;
  }
  body.savedPublic = form.elements.savedPublic.checked;
  try {
    const data = await api("/api/profile", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    currentUser = data.user;
    unreadMessages = Number(data.unreadMessages) || 0;
    unreadNotifications = Number(data.unreadNotifications) || 0;
    notifications = [];
    notificationsLoaded = false;
    renderAccount();
    closeModal("profileModal");
    showToast("Profil güncellendi");
  } catch (error) { showToast(error.message); }
});

const avatarCropper = window.PixelCrop.create(document.querySelector("#avatarCropEditor"), {
  type: "avatar",
  onChange: value => { selectedAvatar = value; }
});
const bannerCropper = window.PixelCrop.create(document.querySelector("#bannerCropEditor"), {
  type: "banner",
  onChange: value => { selectedBanner = value; }
});

document.querySelector("#profileForm").elements.avatar.addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const original = await window.PixelCrop.normalizeFile(file, 1600);
    selectedAvatarOriginal = original;
    avatarCropper.setSource(original);
  } catch (error) {
    showToast(error.message || "Görsel okunamadı.");
  }
});
document.querySelector("#profileForm").elements.banner.addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const original = await window.PixelCrop.normalizeFile(file, 1600);
    selectedBannerOriginal = original;
    bannerCropper.setSource(original);
  } catch (error) {
    showToast(error.message || "Görsel okunamadı.");
  }
});

document.querySelector("#logoutButton").addEventListener("click", async () => {
  await api("/api/auth/logout", { method: "POST" });
  currentUser = null;
  renderAccount();
  closeModal("profileModal");
});

document.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => closeModal(button.dataset.close)));
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeHeaderDropdowns();
    document.querySelectorAll(".modal.open").forEach(modal => closeModal(modal.id));
  }
});

document.querySelector("#filters").addEventListener("click", event => {
  const button = event.target.closest(".filter");
  if (!button) return;
  document.querySelectorAll(".filter").forEach(item => item.classList.remove("active"));
  button.classList.add("active");
  activeCategory = button.dataset.category;
  exploreSeed = generateExploreSeed();
  currentPage = 1;
  loadPhotos().catch(() => {});
});

document.querySelector("#searchForm").addEventListener("submit", event => {
  event.preventDefault();
  query = document.querySelector("#searchInput").value.trim();
  exploreSeed = generateExploreSeed();
  currentPage = 1;
  loadPhotos().catch(() => {});
});

document.querySelector("#searchInput")?.addEventListener("search", event => {
  const nextValue = event.currentTarget.value.trim();
  if (nextValue === "" && query !== "") {
    query = "";
    exploreSeed = generateExploreSeed();
    currentPage = 1;
    loadPhotos().catch(() => {});
  }
});

function syncCardLikeState(photo) {
  if (!photo) return;
  const fav = grid.querySelector(`.card[data-id="${CSS.escape(photo.id)}"] .favorite`);
  if (!fav) return;
  fav.classList.toggle("selected", Boolean(photo.liked));
  fav.setAttribute("aria-pressed", String(Boolean(photo.liked)));
}

grid.addEventListener("click", async event => {
  if (event.target.closest(".card-author")) return;
  const card = event.target.closest(".card");
  if (!card) return;
  const favButton = event.target.closest(".favorite");
  if (favButton) {
    try {
      const data = await api(`/api/photos/${card.dataset.id}/like`, { method: "POST" });
      const photo = photos.find(item => item.id === card.dataset.id);
      if (photo) {
        photo.liked = data.liked;
        photo.likeCount = data.likeCount;
      }
      favButton.classList.toggle("selected", data.liked);
      favButton.setAttribute("aria-pressed", String(data.liked));
      showToast(data.liked ? "Beğenildi" : "Beğeni kaldırıldı");
    } catch (error) {
      showToast(error.message);
      if (!currentUser) openModal("authModal");
    }
    return;
  }
  const photo = photos.find(item => item.id === card.dataset.id);
  if (!photo) return;
  window.PixelPhotoModal.open(photo, {
    showToast,
    canEdit: Boolean(currentUser && photo.ownerId === currentUser.id),
    onAuthRequired: () => {
      if (!currentUser) openModal("authModal");
    },
    onUpdate: updated => {
      syncCardLikeState(updated);
      renderGallery();
    }
  });
});

grid.addEventListener("keydown", event => {
  if ((event.key === "Enter" || event.key === " ") && event.target.classList.contains("card")) event.target.click();
});

function syncUploadNotice() {
  const errorEl = document.querySelector("#uploadError");
  if (!errorEl) return;
  if (!currentUser && galleryMode === "upload") {
    errorEl.textContent = "Fotoğraf yüklemek için giriş yapmalısınız.";
  } else if (errorEl.textContent === "Fotoğraf yüklemek için giriş yapmalısınız.") {
    errorEl.textContent = "";
  }
}

function setMainTab(mode, options = {}) {
  const previousMode = galleryMode;
  galleryMode = mode;
  const isExplore = mode === "explore";
  const isNew = mode === "new";
  const isUpload = mode === "upload";
  document.querySelector(".hero").classList.toggle("hidden", !isExplore);
  document.querySelector("#gallery").classList.toggle("hidden", isUpload);
  document.querySelector(".section-heading").classList.toggle("hidden", !isExplore);
  document.querySelector("#uploadSection").classList.toggle("hidden", !isUpload);
  document.querySelector("#exploreNav").classList.toggle("active", isExplore);
  document.querySelector("#newPhotosNav").classList.toggle("active", isNew);
  document.querySelector("#uploadNav").classList.toggle("active", isUpload);
  renderPagination();
  if (!isUpload && (options.reload !== false) && previousMode !== mode) {
    loadPhotos().catch(() => {});
  } else if (!isUpload) {
    renderGallery();
  }
  syncUploadNotice();
  syncMobileUploadFab();
  if (options.updateUrl !== false) {
    const url = new URL(window.location.href);
    if (isExplore) url.searchParams.delete("tab");
    else url.searchParams.set("tab", mode);
    window.history.replaceState({}, "", url.pathname + url.search);
  }
  if (options.resetScroll !== false && window.scrollY > 0) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

document.querySelector("#exploreNav").addEventListener("click", () => setMainTab("explore"));
document.querySelector("#newPhotosNav").addEventListener("click", () => setMainTab("new"));
document.querySelector("#uploadNav").addEventListener("click", () => setMainTab("upload"));

const imageInput = document.querySelector("#imageInput");
const dropzone = document.querySelector("#dropzone");
const preview = document.querySelector("#preview");

if (imageInput) {
  imageInput.addEventListener("change", () => {
    const file = imageInput.files[0];
    if (!file) return;
    const errorEl = document.querySelector("#uploadError");
    if (errorEl) errorEl.textContent = "";
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      uploadImageData = "";
      imageInput.value = "";
      preview.removeAttribute("src");
      dropzone.classList.remove("has-image");
      if (errorEl) errorEl.textContent = "Seçilen dosya geçerli bir görsel olarak okunamadı.";
    };
    image.onload = () => {
      const maxSize = 1600;
      const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext("2d", { alpha: false }).drawImage(image, 0, 0, canvas.width, canvas.height);
      uploadImageData = canvas.toDataURL("image/jpeg", 0.85);

      preview.src = uploadImageData;
      preview.decoding = "async";
      dropzone.classList.add("has-image");
      URL.revokeObjectURL(objectUrl);
    };
    image.src = objectUrl;
  });
}

document.querySelector("#uploadForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const errorEl = document.querySelector("#uploadError");
  errorEl.textContent = "";
  if (!currentUser) {
    errorEl.textContent = "Fotoğraf yüklemek için giriş yapmalısınız.";
    openModal("authModal");
    return;
  }
  if (!uploadImageData) {
    errorEl.textContent = "Lütfen bir görsel seçin.";
    return;
  }
  const form = event.currentTarget;
  try {
    const data = await api("/api/photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image: uploadImageData,
        title: form.elements.title.value,
        category: form.elements.category.value,
        description: form.elements.description.value
      })
    });
    form.reset();
    uploadImageData = "";
    imageInput.value = "";
    preview.removeAttribute("src");
    dropzone.classList.remove("has-image");
    showToast(data.message || "Görsel admin onayına gönderildi");
    if (data.approved) {
      loadPhotos().catch(() => {});
    }
  } catch (error) {
    errorEl.textContent = error.message;
  }
});

document.querySelectorAll("[data-scroll]").forEach(button => button.addEventListener("click", () => {
  if (galleryMode !== "explore") setMainTab("explore", { resetScroll: false });
  document.querySelector("#gallery").scrollIntoView({ behavior: "smooth" });
}));

document.querySelector("#mobileUploadFab")?.addEventListener("click", event => {
  if (!currentUser) {
    event.preventDefault();
    setAuthTab("login");
    openModal("authModal");
  }
});

const initialParams = new URLSearchParams(window.location.search);
const initialTab = initialParams.get("tab");
const initialAuth = initialParams.get("auth");
if (initialTab === "new" || initialTab === "upload") {
  setMainTab(initialTab, { updateUrl: false, resetScroll: false, reload: false });
}

loadPhotos();
refreshSession().then(() => {
  syncUploadNotice();
  if ((initialAuth === "login" || initialAuth === "signup") && !currentUser) {
    setAuthTab(initialAuth);
    openModal("authModal");
    const url = new URL(window.location.href);
    url.searchParams.delete("auth");
    window.history.replaceState({}, "", url.pathname + url.search);
  }
});

window.addEventListener("pageshow", () => {
  refreshSession().then(syncUploadNotice);
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshSession().then(syncUploadNotice);
});
