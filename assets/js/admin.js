async function api(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "İşlem gerçekleştirilemedi.");
  return data;
}

let currentAdminData = null;
let autoApproveEnabled = false;
let adminConversations = [];
let activeChatUserId = null;
let adminMessageQuery = "";
let activeAdminTab = "users";
const ALL_ADMIN_TABS = ["messages", "users", "photos", "comments", "members", "photoReports", "profileReports"];
const dirtyAdminTabs = new Set(ALL_ADMIN_TABS);

const PHOTO_PAGE_SIZE = 24;
let photoFilterStatus = "all";
let photoSearchQuery = "";
let approvedPhotoSearchQuery = "";
let photoSearchTimer = null;
let approvedPhotoSearchTimer = null;
const photoSectionLimits = { pending: PHOTO_PAGE_SIZE, approved: PHOTO_PAGE_SIZE, removed: PHOTO_PAGE_SIZE };

const COMMENT_PAGE_SIZE = 24;
let publishedCommentSearchQuery = "";
let publishedCommentSearchTimer = null;
let publishedCommentLimit = COMMENT_PAGE_SIZE;

let memberSearchQuery = "";
let memberSearchTimer = null;

function renderIdBadge(label, value) {
  if (!value) return "";
  return `<button type="button" class="admin-id-badge" data-copy-id="${escapeHtml(value)}" title="ID'yi kopyala">${label ? `<span>${escapeHtml(label)}:</span> ` : ""}${escapeHtml(value)}</button>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 1800);
}

function renderAutoApproveButton() {
  const button = document.querySelector("#autoApproveToggle");
  const badge = document.querySelector("#autoApproveBadge");
  if (!button || !badge) return;
  button.classList.toggle("active", autoApproveEnabled);
  button.setAttribute("aria-pressed", autoApproveEnabled ? "true" : "false");
  badge.textContent = autoApproveEnabled ? "Açık" : "Kapalı";
}

function openDevPasswordModal() {
  const modal = document.querySelector("#devPasswordModal");
  const title = document.querySelector("#devPasswordTitle");
  const desc = document.querySelector("#devPasswordDesc");
  const submitBtn = document.querySelector("#devPasswordSubmit");
  const input = document.querySelector("#devPasswordInput");
  const errorEl = document.querySelector("#devPasswordError");
  if (!modal || !input) return;
  const turningOn = !autoApproveEnabled;
  if (title) title.textContent = turningOn ? "Otomatik Onay Modunu Aç" : "Otomatik Onay Modunu Kapat";
  if (desc) {
    desc.textContent = turningOn
      ? "Admin onayı gerektiren tüm işlemler otomatik olarak onaylanacaktır. Devam etmek için geliştirici şifresini girin."
      : "Otomatik onay modunu kapatmak için geliştirici şifresini girin.";
  }
  if (submitBtn) submitBtn.textContent = turningOn ? "Modu Aç" : "Modu Kapat";
  if (errorEl) errorEl.textContent = "";
  input.value = "";
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  setTimeout(() => input.focus(), 20);
}

function closeDevPasswordModal() {
  const modal = document.querySelector("#devPasswordModal");
  const input = document.querySelector("#devPasswordInput");
  const errorEl = document.querySelector("#devPasswordError");
  if (!modal) return;
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  if (input) input.value = "";
  if (errorEl) errorEl.textContent = "";
}

async function checkAdmin() {
  try {
    const data = await api("/api/admin/session");
    if (!data.admin) {
      window.location.replace("/");
      return false;
    }
    autoApproveEnabled = Boolean(data.autoApprove);
    renderAutoApproveButton();
    return true;
  } catch {
    window.location.replace("/");
    return false;
  }
}

function markAllTabsDirty() {
  ALL_ADMIN_TABS.forEach(tab => dirtyAdminTabs.add(tab));
}

function updateAdminCounts() {
  if (!currentAdminData) return;
  const users = currentAdminData.users || [];
  const photos = currentAdminData.photos || [];
  const comments = currentAdminData.comments || [];
  const pendingUsers = users.filter(user => user.status === "pending");
  const pendingPhotos = photos.filter(photo => photo.status === "pending");
  const pendingComments = comments.filter(comment => comment.status === "pending");
  const reportedComments = comments.filter(comment => Array.isArray(comment.reports) && comment.reports.length > 0);
  document.querySelector("#userCount").textContent = pendingUsers.length;
  document.querySelector("#photoCount").textContent = pendingPhotos.length;
  document.querySelector("#commentCount").textContent = pendingComments.length + reportedComments.length;
  document.querySelector("#memberCount").textContent = users.length;
  document.querySelector("#photoReportCount").textContent = (currentAdminData.photoReports || []).length;
  document.querySelector("#profileReportCount").textContent = (currentAdminData.profileReports || []).length;
  document.querySelector("#adminMessageCount").textContent = Number(currentAdminData.unreadAdminMessages) || 0;
}

function renderUsersTab() {
  const pendingUsers = (currentAdminData?.users || []).filter(user => user.status === "pending");
  document.querySelector("#adminUsers").innerHTML = pendingUsers.length ? pendingUsers.map(user => `
    <div class="admin-row">
      <div class="avatar-placeholder">${escapeHtml(user.name.charAt(0).toUpperCase())}</div>
      <div>
        <h3>${escapeHtml(user.name)}</h3>
        <p>@${escapeHtml(user.username)} · ${escapeHtml(user.email)}</p>
        <div class="admin-id-row">${renderIdBadge("Kullanıcı ID", user.id)}</div>
      </div>
      <div class="admin-row-actions">
        <button class="approve-button" type="button" data-user-action="approve" data-id="${user.id}">Onayla</button>
        <button class="reject-button" type="button" data-user-action="reject" data-id="${user.id}">Reddet</button>
      </div>
    </div>`).join("") : `<p class="empty-state">Onay bekleyen kullanıcı yok.</p>`;
}

const PHOTO_THUMB_PLACEHOLDER = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='64' height='64' fill='%23dceff3'/%3E%3C/svg%3E";
const PHOTO_CATEGORIES = ["Doğa", "Plaj", "Şehir", "Portre", "Mimari", "Seyahat"];

function renderPhotoRow(photo, status) {
  const statusLabel = status === "approved"
    ? "Yayında"
    : status === "removed"
      ? "Yayından kaldırıldı"
      : "Onay bekliyor";
  const categoryOptions = PHOTO_CATEGORIES.map(cat =>
    `<option value="${escapeHtml(cat)}"${photo.category === cat ? " selected" : ""}>${escapeHtml(cat)}</option>`
  ).join("");
  const categorySelectHtml = `<select class="admin-category-select" data-photo-category-select data-id="${photo.id}" aria-label="${escapeHtml(photo.title)} kategorisi">${categoryOptions}</select>`;
  const actionsHtml = status === "approved"
    ? `${categorySelectHtml}<button class="reject-button" type="button" data-photo-action="remove" data-id="${photo.id}">Yayından Kaldır</button>`
    : status === "removed"
      ? `${categorySelectHtml}<button class="approve-button" type="button" data-photo-action="restore" data-id="${photo.id}">Tekrar Yayına Al</button>`
      : `${categorySelectHtml}<button class="approve-button" type="button" data-photo-action="approve" data-id="${photo.id}">Onayla</button>
         <button class="reject-button" type="button" data-photo-action="reject" data-id="${photo.id}">Reddet</button>`;
  const thumbSrc = photo.thumbUrl || photo.image || PHOTO_THUMB_PLACEHOLDER;
  return `
    <div class="admin-row photo-admin-row" data-photo-id="${photo.id}" tabindex="0" role="button" aria-label="${escapeHtml(photo.title)} fotoğrafını aç">
      <img src="${escapeHtml(thumbSrc)}" alt="" width="64" height="64" loading="lazy" decoding="async" fetchpriority="low" />
      <div>
        <h3>${escapeHtml(photo.title)}</h3>
        <p data-photo-meta>${escapeHtml(photo.category)} · ${escapeHtml(photo.ownerName)} · ${statusLabel}</p>
        <div class="admin-id-row">${renderIdBadge("Fotoğraf ID", photo.id)}${photo.ownerId ? renderIdBadge("Kullanıcı ID", photo.ownerId) : ""}</div>
      </div>
      <div class="admin-row-actions">${actionsHtml}</div>
    </div>`;
}

function photoMatchesTerm(photo, term) {
  if (!term) return true;
  return `${photo.id || ""} ${photo.ownerId || ""} ${photo.title || ""} ${photo.category || ""} ${photo.ownerName || ""} ${photo.ownerUsername || ""}`
    .toLocaleLowerCase("tr")
    .includes(term);
}

function getFilteredPhotosByStatus() {
  const photos = currentAdminData?.photos || [];
  const globalTerm = photoSearchQuery.trim().toLocaleLowerCase("tr");
  const approvedTerm = approvedPhotoSearchQuery.trim().toLocaleLowerCase("tr");
  const pending = [];
  const approved = [];
  const removed = [];
  for (let i = 0; i < photos.length; i += 1) {
    const photo = photos[i];
    if (!photoMatchesTerm(photo, globalTerm)) continue;
    if (photo.status === "pending") pending.push(photo);
    else if (photo.status === "approved") {
      if (photoMatchesTerm(photo, approvedTerm)) approved.push(photo);
    }
    else if (photo.status === "removed") removed.push(photo);
  }
  return { pending, approved, removed };
}

function ensurePhotosToolbar() {
  const container = document.querySelector("#adminPhotos");
  if (container.querySelector("#adminPhotosSections")) return;
  container.innerHTML = `
    <div class="photo-toolbar">
      <div class="photo-filter-tabs" role="tablist" aria-label="Fotoğraf durumu filtresi">
        <button type="button" class="photo-filter-btn active" data-photo-filter="all">Tümü <span data-filter-count="all">0</span></button>
        <button type="button" class="photo-filter-btn" data-photo-filter="pending">Onay Bekleyen <span data-filter-count="pending">0</span></button>
        <button type="button" class="photo-filter-btn" data-photo-filter="approved">Yayında <span data-filter-count="approved">0</span></button>
        <button type="button" class="photo-filter-btn" data-photo-filter="removed">Kaldırılan <span data-filter-count="removed">0</span></button>
      </div>
      <input id="adminPhotoSearch" class="photo-search-input" type="search" placeholder="Başlık, kategori, kullanıcı veya ID ara..." aria-label="Fotoğraflarda ara" />
    </div>
    <div id="adminPhotosSections" class="photo-sections-wrap"></div>`;
}

function renderPhotoSection(status, heading, list, emptyText) {
  const limit = photoSectionLimits[status] || PHOTO_PAGE_SIZE;
  const visible = list.slice(0, limit);
  const remaining = Math.max(0, list.length - visible.length);
  const searchHtml = status === "approved"
    ? `<input id="adminApprovedPhotoSearch" class="photo-search-input section-search-input" type="search" value="${escapeHtml(approvedPhotoSearchQuery)}" placeholder="Yayında olanlarda başlık, kullanıcı veya ID ara..." aria-label="Yayında olan fotoğraflarda ara" />`
    : "";
  return `
    <div class="photo-section" data-photo-section="${status}">
      <div class="photo-section-heading">
        <div class="section-heading-left"><h2>${heading}</h2><span data-photo-section-count="${status}">${list.length}</span></div>
        ${searchHtml}
      </div>
      <div class="photo-section-rows" data-photo-section-rows="${status}">
        ${visible.length ? visible.map(photo => renderPhotoRow(photo, status)).join("") : `<p class="empty-state">${emptyText}</p>`}
      </div>
      <div class="section-footer" data-photo-section-footer="${status}">
        ${remaining > 0 ? `<button type="button" class="load-more-button" data-load-more-section="${status}">Daha Fazla Göster (${remaining} kalan)</button>` : ""}
      </div>
    </div>`;
}

function updateApprovedPhotoSectionInPlace() {
  const grouped = getFilteredPhotosByStatus();
  const list = grouped.approved;
  const limit = photoSectionLimits.approved || PHOTO_PAGE_SIZE;
  const visible = list.slice(0, limit);
  const remaining = Math.max(0, list.length - visible.length);
  const rowsEl = document.querySelector('[data-photo-section-rows="approved"]');
  const countEl = document.querySelector('[data-photo-section-count="approved"]');
  const footerEl = document.querySelector('[data-photo-section-footer="approved"]');
  if (countEl) countEl.textContent = list.length;
  if (rowsEl) {
    rowsEl.innerHTML = visible.length
      ? visible.map(photo => renderPhotoRow(photo, "approved")).join("")
      : `<p class="empty-state">${approvedPhotoSearchQuery.trim() ? "Aramanızla eşleşen yayında fotoğraf yok." : "Yayında fotoğraf yok."}</p>`;
  }
  if (footerEl) {
    footerEl.innerHTML = remaining > 0
      ? `<button type="button" class="load-more-button" data-load-more-section="approved">Daha Fazla Göster (${remaining} kalan)</button>`
      : "";
  }
  const approvedBadge = document.querySelector('[data-filter-count="approved"]');
  const allBadge = document.querySelector('[data-filter-count="all"]');
  if (approvedBadge) approvedBadge.textContent = list.length;
  if (allBadge) allBadge.textContent = grouped.pending.length + grouped.approved.length + grouped.removed.length;
}

function renderPhotosTab() {
  ensurePhotosToolbar();
  const container = document.querySelector("#adminPhotos");
  const grouped = getFilteredPhotosByStatus();
  const allCount = grouped.pending.length + grouped.approved.length + grouped.removed.length;

  const counts = {
    all: allCount,
    pending: grouped.pending.length,
    approved: grouped.approved.length,
    removed: grouped.removed.length
  };
  container.querySelectorAll("[data-photo-filter]").forEach(btn => {
    const key = btn.dataset.photoFilter;
    btn.classList.toggle("active", key === photoFilterStatus);
    const badge = btn.querySelector(`[data-filter-count="${key}"]`);
    if (badge) badge.textContent = counts[key] ?? 0;
  });

  const sections = [];
  if (photoFilterStatus === "all" || photoFilterStatus === "pending") {
    sections.push(renderPhotoSection("pending", "Onay Bekleyen Fotoğraflar", grouped.pending, "Onay bekleyen fotoğraf yok."));
  }
  if (photoFilterStatus === "all" || photoFilterStatus === "approved") {
    sections.push(renderPhotoSection("approved", "Yayında Olanlar", grouped.approved, "Yayında fotoğraf yok."));
  }
  if (photoFilterStatus === "all" || photoFilterStatus === "removed") {
    sections.push(renderPhotoSection("removed", "Yayından Kaldırılanlar", grouped.removed, "Yayından kaldırılan fotoğraf yok."));
  }
  container.querySelector("#adminPhotosSections").innerHTML = sections.join("");
}

function appendMorePhotos(status) {
  const grouped = getFilteredPhotosByStatus();
  const list = grouped[status] || [];
  const prevLimit = photoSectionLimits[status] || PHOTO_PAGE_SIZE;
  const nextLimit = prevLimit + PHOTO_PAGE_SIZE;
  photoSectionLimits[status] = nextLimit;
  const nextBatch = list.slice(prevLimit, nextLimit);
  const rowsContainer = document.querySelector(`[data-photo-section-rows="${status}"]`);
  if (rowsContainer && nextBatch.length) {
    rowsContainer.insertAdjacentHTML("beforeend", nextBatch.map(photo => renderPhotoRow(photo, status)).join(""));
  }
  const loadMoreBtn = document.querySelector(`[data-load-more-section="${status}"]`);
  const remaining = Math.max(0, list.length - nextLimit);
  if (loadMoreBtn) {
    if (remaining > 0) loadMoreBtn.textContent = `Daha Fazla Göster (${remaining} kalan)`;
    else loadMoreBtn.remove();
  }
}

function renderCommentRow(comment, mode) {
  const displayUser = comment.userId === "admin"
    ? "Pixel Stock"
    : (comment.username ? `@${comment.username}` : (comment.name || "Kullanıcı"));
  const initial = escapeHtml(String(comment.username || comment.name || "?").charAt(0).toUpperCase());
  const reports = Array.isArray(comment.reports) ? comment.reports : [];
  const reportReasonsHtml = mode === "reported" && reports.length
    ? `<p class="comment-report-reasons">Şikayet (${reports.length}): ${escapeHtml(reports.map(r => r.reason || "Belirtilmedi").join(" · "))}</p>`
    : "";
  const actionsHtml = mode === "pending"
    ? `<button class="approve-button" type="button" data-comment-action="approve" data-id="${escapeHtml(comment.id)}">Onayla</button>
       <button class="reject-button" type="button" data-comment-action="reject" data-id="${escapeHtml(comment.id)}">Reddet</button>`
    : mode === "reported"
      ? `<button class="approve-button" type="button" data-comment-action="resolve-reports" data-id="${escapeHtml(comment.id)}">Şikayeti Çöz</button>
         <button class="reject-button" type="button" data-comment-action="remove" data-id="${escapeHtml(comment.id)}">Yorumu Kaldır</button>`
      : `<button class="reject-button" type="button" data-comment-action="remove" data-id="${escapeHtml(comment.id)}">Yorumu Kaldır</button>`;
  return `
    <div class="admin-row">
      <div class="avatar-placeholder">${initial}</div>
      <div>
        <h3>${escapeHtml(displayUser)}${comment.parentId ? ` <span class="admin-reply-tag">Yanıt</span>` : ""}</h3>
        <p>${escapeHtml(comment.text)} · ${escapeHtml(comment.photoTitle || "")}</p>
        ${reportReasonsHtml}
        <div class="admin-id-row">
          ${renderIdBadge("Yorum ID", comment.id)}
          ${comment.parentId ? renderIdBadge("Üst Yorum ID", comment.parentId) : ""}
          ${renderIdBadge("Fotoğraf ID", comment.photoId)}
          ${comment.userId ? renderIdBadge("Kullanıcı ID", comment.userId) : ""}
        </div>
      </div>
      <div class="admin-row-actions">${actionsHtml}</div>
    </div>`;
}

function getGroupedComments() {
  const all = currentAdminData?.comments || [];
  const pending = [];
  const reported = [];
  const approved = [];
  const term = publishedCommentSearchQuery.trim().toLocaleLowerCase("tr");
  for (let i = 0; i < all.length; i += 1) {
    const comment = all[i];
    if (comment.status === "pending") {
      pending.push(comment);
      continue;
    }
    if (Array.isArray(comment.reports) && comment.reports.length > 0) {
      reported.push(comment);
    }
    if (comment.status === "approved") {
      if (!term) {
        approved.push(comment);
      } else {
        const haystack = `${comment.id || ""} ${comment.parentId || ""} ${comment.photoId || ""} ${comment.userId || ""} ${comment.username || ""} ${comment.name || ""} ${comment.text || ""} ${comment.photoTitle || ""}`.toLocaleLowerCase("tr");
        if (haystack.includes(term)) approved.push(comment);
      }
    }
  }
  return { pending, reported, approved };
}

function ensureCommentsLayout() {
  const container = document.querySelector("#adminComments");
  if (container.querySelector("#adminCommentsPublishedRows")) return;
  container.innerHTML = `
    <div class="photo-section" data-comment-section="pending">
      <div class="photo-section-heading">
        <div class="section-heading-left"><h2>Onay Bekleyen Yorumlar</h2><span id="pendingCommentsCount">0</span></div>
      </div>
      <div class="photo-section-rows" id="adminCommentsPendingRows"></div>
    </div>
    <div class="photo-section" data-comment-section="reported">
      <div class="photo-section-heading">
        <div class="section-heading-left"><h2>Şikayet Edilen Yorumlar</h2><span id="reportedCommentsCount">0</span></div>
      </div>
      <div class="photo-section-rows" id="adminCommentsReportedRows"></div>
    </div>
    <div class="photo-section" data-comment-section="approved">
      <div class="photo-section-heading">
        <div class="section-heading-left"><h2>Yayında Olan Yorumlar</h2><span id="publishedCommentsCount">0</span></div>
        <input id="adminPublishedCommentSearch" class="photo-search-input section-search-input" type="search" placeholder="Yorum, kullanıcı, fotoğraf veya ID ara..." aria-label="Yayında olan yorumlarda ara" />
      </div>
      <div class="photo-section-rows" id="adminCommentsPublishedRows"></div>
      <div class="section-footer" id="adminCommentsPublishedFooter"></div>
    </div>`;
}

function renderPublishedCommentsList(approved) {
  const rowsEl = document.querySelector("#adminCommentsPublishedRows");
  const countEl = document.querySelector("#publishedCommentsCount");
  const footerEl = document.querySelector("#adminCommentsPublishedFooter");
  if (!rowsEl) return;
  if (countEl) countEl.textContent = approved.length;
  const visible = approved.slice(0, publishedCommentLimit);
  const remaining = Math.max(0, approved.length - visible.length);
  rowsEl.innerHTML = visible.length
    ? visible.map(comment => renderCommentRow(comment, "approved")).join("")
    : `<p class="empty-state">${publishedCommentSearchQuery.trim() ? "Aramanızla eşleşen yayında yorum yok." : "Yayında olan yorum yok."}</p>`;
  if (footerEl) {
    footerEl.innerHTML = remaining > 0
      ? `<button type="button" class="load-more-button" data-load-more-comments>Daha Fazla Göster (${remaining} kalan)</button>`
      : "";
  }
}

function renderCommentsTab() {
  ensureCommentsLayout();
  const { pending, reported, approved } = getGroupedComments();
  document.querySelector("#pendingCommentsCount").textContent = pending.length;
  document.querySelector("#reportedCommentsCount").textContent = reported.length;
  document.querySelector("#adminCommentsPendingRows").innerHTML = pending.length
    ? pending.map(comment => renderCommentRow(comment, "pending")).join("")
    : `<p class="empty-state">Onay bekleyen yorum yok.</p>`;
  document.querySelector("#adminCommentsReportedRows").innerHTML = reported.length
    ? reported.map(comment => renderCommentRow(comment, "reported")).join("")
    : `<p class="empty-state">Şikayet edilen yorum yok.</p>`;
  renderPublishedCommentsList(approved);
}

function ensureMembersLayout() {
  const container = document.querySelector("#adminMembers");
  if (container.querySelector("#adminMembersRows")) return;
  container.innerHTML = `
    <div class="photo-toolbar">
      <div class="section-heading-left"><h2>Kayıtlı Kullanıcılar</h2><span id="filteredMembersCount">0</span></div>
      <input id="adminMemberSearch" class="photo-search-input" type="search" placeholder="İsim, kullanıcı adı, e-posta veya ID ara..." aria-label="Kullanıcılarda ara" />
    </div>
    <div id="adminMembersRows" class="photo-section-rows"></div>`;
}

function renderMembersTab() {
  ensureMembersLayout();
  const users = currentAdminData?.users || [];
  const term = memberSearchQuery.trim().replace(/^@/, "").toLocaleLowerCase("tr");
  const filtered = term
    ? users.filter(user => `${user.id || ""} ${user.name || ""} ${user.username || ""} ${user.email || ""}`.toLocaleLowerCase("tr").includes(term))
    : users;
  const countEl = document.querySelector("#filteredMembersCount");
  if (countEl) countEl.textContent = filtered.length;
  document.querySelector("#adminMembersRows").innerHTML = filtered.length ? filtered.map(user => `
    <div class="admin-row">
      <div class="avatar-placeholder">${escapeHtml(user.name.charAt(0).toUpperCase())}</div>
      <div>
        <h3>${escapeHtml(user.name)} · @${escapeHtml(user.username)}</h3>
        <p>${escapeHtml(user.email)} · ${user.status === "approved" ? "Aktif" : user.status === "pending" ? "Onay bekliyor" : "Reddedildi"}</p>
        <div class="admin-id-row">${renderIdBadge("Kullanıcı ID", user.id)}</div>
      </div>
      <div class="admin-row-actions"><button class="approve-button" type="button" data-message-user="${escapeHtml(user.id)}">Mesaj</button><button class="approve-button" type="button" data-open-profile="${escapeHtml(user.username)}">Profili Gör</button><button class="${user.blocked ? "approve-button" : "reject-button"}" type="button" data-ban-action="${user.blocked ? "unblock" : "block"}" data-id="${user.id}">${user.blocked ? "Engeli Kaldır" : "Engelle"}</button></div>
    </div>`).join("") : `<p class="empty-state">${term ? "Aramanızla eşleşen kullanıcı bulunamadı." : "Kayıtlı kullanıcı yok."}</p>`;
}

function renderPhotoReportsTab() {
  const reports = currentAdminData?.photoReports || [];
  document.querySelector("#adminPhotoReports").innerHTML = reports.length ? reports.map(report => `
    <div class="admin-row photo-admin-row" data-photo-id="${report.photoId}" tabindex="0" role="button" aria-label="${escapeHtml(report.photoTitle)} fotoğrafını aç">
      <img src="${escapeHtml(report.image)}" alt="" width="64" height="64" loading="lazy" decoding="async" fetchpriority="low" />
      <div>
        <h3>${escapeHtml(report.photoTitle)}</h3>
        <p>${escapeHtml(report.reason)} · ${escapeHtml(report.ownerName)}</p>
        <div class="admin-id-row">${renderIdBadge("Fotoğraf ID", report.photoId)}</div>
      </div>
      <div class="admin-row-actions">
        <button class="approve-button" type="button" data-photo-report-action="resolve" data-id="${report.photoId}">Şikayeti Çöz</button>
        <button class="reject-button" type="button" data-photo-report-action="remove" data-id="${report.photoId}">Fotoğrafı Kaldır</button>
      </div>
    </div>`).join("") : `<p class="empty-state">Şikayet edilen fotoğraf yok.</p>`;
}

function renderProfileReportsTab() {
  const reports = currentAdminData?.profileReports || [];
  document.querySelector("#adminProfileReports").innerHTML = reports.length ? reports.map(report => `
    <div class="admin-row">
      <div class="avatar-placeholder">!</div>
      <div>
        <h3>@${escapeHtml(report.profileUsername)} · ${escapeHtml(report.profileName)}</h3>
        <p>${escapeHtml(report.reason)}</p>
        <div class="admin-id-row">${renderIdBadge("Kullanıcı ID", report.userId)}</div>
      </div>
      <div class="admin-row-actions">
        <button class="approve-button" type="button" data-profile-report-action="resolve" data-id="${report.id}">Şikayeti Çöz</button>
        <button class="reject-button" type="button" data-profile-report-action="block" data-id="${report.id}">Profili Engelle</button>
      </div>
    </div>`).join("") : `<p class="empty-state">Şikayet edilen profil yok.</p>`;
}

function renderTabIfDirty(tab) {
  if (!currentAdminData || !dirtyAdminTabs.has(tab)) return;
  dirtyAdminTabs.delete(tab);
  if (tab === "messages") {
    renderAdminConversations();
    if (activeChatUserId) renderAdminChat();
  } else if (tab === "users") {
    renderUsersTab();
  } else if (tab === "photos") {
    renderPhotosTab();
  } else if (tab === "comments") {
    renderCommentsTab();
  } else if (tab === "members") {
    renderMembersTab();
  } else if (tab === "photoReports") {
    renderPhotoReportsTab();
  } else if (tab === "profileReports") {
    renderProfileReportsTab();
  }
}

async function loadData() {
  const data = await api("/api/admin/data");
  currentAdminData = data;
  autoApproveEnabled = Boolean(data.autoApprove);
  renderAutoApproveButton();
  adminConversations = data.adminConversations || [];
  updateAdminCounts();
  markAllTabsDirty();
  renderTabIfDirty(activeAdminTab);
}

function switchAdminTab(tab) {
  activeAdminTab = tab;
  document.querySelectorAll("[data-admin-tab]").forEach(item => {
    item.classList.toggle("active", item.dataset.adminTab === tab);
  });
  document.querySelector("#adminMessages").classList.toggle("hidden", tab !== "messages");
  document.querySelector("#adminUsers").classList.toggle("hidden", tab !== "users");
  document.querySelector("#adminPhotos").classList.toggle("hidden", tab !== "photos");
  document.querySelector("#adminComments").classList.toggle("hidden", tab !== "comments");
  document.querySelector("#adminMembers").classList.toggle("hidden", tab !== "members");
  document.querySelector("#adminPhotoReports").classList.toggle("hidden", tab !== "photoReports");
  document.querySelector("#adminProfileReports").classList.toggle("hidden", tab !== "profileReports");
  const titles = {
    messages: "Mesajlar",
    users: "Kayıt Onayları",
    photos: "Fotoğraflar",
    comments: "Yorumlar",
    members: "Kullanıcılar",
    photoReports: "Şikayet Edilen Fotoğraflar",
    profileReports: "Şikayet Edilen Profiller"
  };
  document.querySelector("#panelTitle").textContent = titles[tab] || "Yönetim Paneli";
  renderTabIfDirty(tab);
}

function renderAdminConversations() {
  const container = document.querySelector("#adminConversations");
  if (!container) return;
  const term = adminMessageQuery.trim().replace(/^@/, "").toLocaleLowerCase("tr");
  const filteredConvs = adminConversations.filter(conv => {
    if (!term) return true;
    return `${conv.peer.id || ""} ${conv.peer.name || ""} ${conv.peer.username || ""}`.toLocaleLowerCase("tr").includes(term);
  });
  const convPeerIds = new Set(adminConversations.map(conv => conv.peer.id));
  const extraUsers = (currentAdminData?.users || []).filter(user => {
    if (convPeerIds.has(user.id)) return false;
    if (!term) return false;
    return `${user.id || ""} ${user.name || ""} ${user.username || ""}`.toLocaleLowerCase("tr").includes(term);
  });

  if (!filteredConvs.length && !extraUsers.length) {
    container.innerHTML = `<p class="admin-chat-empty">${term ? "Eşleşen kullanıcı bulunamadı." : "Henüz konuşma yok."}</p>`;
    return;
  }

  const renderUserBtn = (user, lastText, unreadCount) => {
    const avatarHtml = user.avatar
      ? `<img src="${escapeHtml(user.avatar)}" alt="" loading="lazy" decoding="async" />`
      : escapeHtml(String(user.name || user.username || "?").charAt(0).toUpperCase());
    const badgeHtml = unreadCount > 0 ? `<span class="admin-unread-badge">${unreadCount}</span>` : "";
    return `
      <button class="admin-conversation ${activeChatUserId === user.id ? "active" : ""}" type="button" data-chat-user-id="${escapeHtml(user.id)}">
        <div class="admin-conv-avatar">${avatarHtml}</div>
        <div class="admin-conv-copy">
          <div class="admin-conv-top">
            <strong>@${escapeHtml(user.username)}</strong>
            ${badgeHtml}
          </div>
          <span>${escapeHtml(lastText)}</span>
          <small>${escapeHtml(user.name || "")}</small>
        </div>
      </button>`;
  };

  let html = filteredConvs.map(conv =>
    renderUserBtn(conv.peer, conv.messages.at(-1)?.text || "Mesaj yok", conv.unreadCount || 0)
  ).join("");

  if (extraUsers.length) {
    html += `<div class="admin-conv-section-label">Kullanıcılar</div>`;
    html += extraUsers.map(user => renderUserBtn(user, "Sohbet başlat", 0)).join("");
  }

  container.innerHTML = html;
}

function getChatPeerById(userId) {
  const fromConv = adminConversations.find(conv => conv.peer.id === userId)?.peer;
  if (fromConv) return fromConv;
  return (currentAdminData?.users || []).find(user => user.id === userId) || null;
}

function renderAdminChat() {
  const header = document.querySelector("#adminChatHeader");
  const body = document.querySelector("#adminChatBody");
  if (!header || !body) return;
  const peer = getChatPeerById(activeChatUserId);
  if (!peer) {
    header.innerHTML = `<p>Bir kullanıcı seçin</p>`;
    body.innerHTML = `<p class="admin-chat-empty">Mesajlaşmak için soldan bir kullanıcı seçin</p>`;
    return;
  }
  const avatarHtml = peer.avatar
    ? `<img src="${escapeHtml(peer.avatar)}" alt="" />`
    : escapeHtml(String(peer.name || peer.username || "?").charAt(0).toUpperCase());
  header.innerHTML = `
    <div class="admin-chat-peer">
      <div class="admin-conv-avatar">${avatarHtml}</div>
      <div>
        <h2>@${escapeHtml(peer.username)}</h2>
        <small>${escapeHtml(peer.name || "")}</small>
      </div>
    </div>
    <button class="reject-button admin-chat-delete-btn" type="button" id="deleteAdminConversationButton">Sohbeti Sil</button>`;

  const conv = adminConversations.find(item => item.peer.id === peer.id);
  const messages = conv?.messages || [];
  body.innerHTML = messages.length
    ? messages.map(message => {
        const isMine = message.fromId === "admin";
        const actionHtml = message.action?.url && message.action?.label
          ? `<div class="admin-bubble-actions"><a class="admin-message-action-btn" href="${escapeHtml(message.action.url)}" target="_blank" rel="noopener">${escapeHtml(message.action.label)}</a></div>`
          : "";
        return `
          <div class="admin-bubble-row ${isMine ? "mine" : ""}">
            <div class="admin-bubble">
              ${isMine ? `<span class="admin-bubble-sender">Pixel Stock</span>` : ""}
              <p>${escapeHtml(message.text)}</p>
              ${actionHtml}
            </div>
            ${isMine ? `<div class="admin-bubble-avatar"><img src="/assets/favicon.svg" alt="Pixel Stock" /></div>` : ""}
          </div>`;
      }).join("")
    : `<p class="admin-chat-empty">Bu kullanıcıyla henüz mesaj yok. İlk mesajı gönderin.</p>`;
  body.scrollTop = body.scrollHeight;
}

async function markAdminConversationRead(userId) {
  const conv = adminConversations.find(item => item.peer.id === userId);
  if (!conv || !conv.unreadCount) return;
  conv.unreadCount = 0;
  renderAdminConversations();
  try {
    const data = await api("/api/admin/messages/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId })
    });
    document.querySelector("#adminMessageCount").textContent = Number(data.unreadAdminMessages) || 0;
  } catch {}
}

async function refreshAdminMessages() {
  const data = await api("/api/admin/messages/conversations");
  adminConversations = data.conversations || [];
  document.querySelector("#adminMessageCount").textContent = Number(data.unreadAdminMessages) || 0;
  renderAdminConversations();
  if (activeChatUserId) renderAdminChat();
}

function openAdminChatWith(userId) {
  activeChatUserId = userId;
  switchAdminTab("messages");
  renderAdminConversations();
  renderAdminChat();
  void markAdminConversationRead(userId);
}

document.querySelectorAll("[data-admin-tab]").forEach(button => button.addEventListener("click", () => {
  switchAdminTab(button.dataset.adminTab);
  if (button.dataset.adminTab === "messages") {
    void refreshAdminMessages().catch(() => {});
  }
}));

document.querySelector("#adminMessageSearch")?.addEventListener("input", event => {
  adminMessageQuery = event.currentTarget.value;
  renderAdminConversations();
});

document.querySelector("#adminChatHeader")?.addEventListener("click", async event => {
  if (!event.target.closest("#deleteAdminConversationButton") || !activeChatUserId) return;
  const peer = getChatPeerById(activeChatUserId);
  const label = peer ? `@${peer.username}` : "bu kullanıcı";
  if (!window.confirm(`${label} ile olan sohbeti silmek istediğinize emin misiniz?`)) return;
  const targetUserId = activeChatUserId;
  try {
    const data = await api(`/api/admin/messages/conversations/${encodeURIComponent(targetUserId)}`, {
      method: "DELETE"
    });
    adminConversations = adminConversations.filter(item => item.peer.id !== targetUserId);
    activeChatUserId = null;
    document.querySelector("#adminMessageCount").textContent = Number(data.unreadAdminMessages) || 0;
    renderAdminConversations();
    renderAdminChat();
    showToast("Sohbet silindi.");
  } catch (error) {
    showToast(error.message);
  }
});

document.querySelector("#adminConversations")?.addEventListener("click", event => {
  const button = event.target.closest("[data-chat-user-id]");
  if (!button) return;
  activeChatUserId = button.dataset.chatUserId;
  renderAdminConversations();
  renderAdminChat();
  void markAdminConversationRead(activeChatUserId);
});

document.querySelector("#adminSendForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!activeChatUserId) {
    showToast("Önce bir kullanıcı seçin");
    return;
  }
  try {
    await api("/api/admin/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: activeChatUserId, text: form.text.value })
    });
    form.reset();
    await refreshAdminMessages();
  } catch (error) {
    showToast(error.message);
  }
});

document.querySelector("#adminUsers").addEventListener("click", async event => {
  const button = event.target.closest("[data-user-action]");
  if (!button) return;
  try {
    await api(`/api/admin/users/${button.dataset.id}/${button.dataset.userAction}`, { method:"POST" });
    await loadData();
    showToast(button.dataset.userAction === "approve" ? "Kullanıcı onaylandı" : "Kullanıcı reddedildi");
  } catch (error) { showToast(error.message); }
});

document.addEventListener("click", event => {
  const copyBtn = event.target.closest("[data-copy-id]");
  if (!copyBtn) return;
  event.stopPropagation();
  const idValue = copyBtn.dataset.copyId || "";
  if (!idValue) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(idValue).then(() => showToast("ID kopyalandı")).catch(() => {});
  }
});

document.querySelector("#adminPhotos").addEventListener("input", event => {
  if (event.target.id === "adminPhotoSearch") {
    const value = event.target.value;
    clearTimeout(photoSearchTimer);
    photoSearchTimer = setTimeout(() => {
      photoSearchQuery = value;
      photoSectionLimits.pending = PHOTO_PAGE_SIZE;
      photoSectionLimits.approved = PHOTO_PAGE_SIZE;
      photoSectionLimits.removed = PHOTO_PAGE_SIZE;
      renderPhotosTab();
    }, 120);
    return;
  }
  if (event.target.id === "adminApprovedPhotoSearch") {
    const value = event.target.value;
    clearTimeout(approvedPhotoSearchTimer);
    approvedPhotoSearchTimer = setTimeout(() => {
      approvedPhotoSearchQuery = value;
      photoSectionLimits.approved = PHOTO_PAGE_SIZE;
      updateApprovedPhotoSectionInPlace();
    }, 120);
  }
});

document.querySelector("#adminPhotos").addEventListener("change", async event => {
  const select = event.target.closest("[data-photo-category-select]");
  if (!select) return;
  const photoId = select.dataset.id;
  const newCategory = select.value;
  const target = (currentAdminData?.photos || []).find(item => item.id === photoId);
  const prevCategory = target?.category || PHOTO_CATEGORIES[0];
  select.disabled = true;
  try {
    const data = await api(`/api/admin/photos/${encodeURIComponent(photoId)}/category`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: newCategory })
    });
    const updatedCategory = data.category || newCategory;
    if (target) target.category = updatedCategory;
    if (photoSearchQuery.trim()) {
      renderPhotosTab();
    } else {
      const row = select.closest(".photo-admin-row");
      const meta = row?.querySelector("[data-photo-meta]");
      if (meta && target) {
        const statusLabel = target.status === "approved"
          ? "Yayında"
          : target.status === "removed"
            ? "Yayından kaldırıldı"
            : "Onay bekliyor";
        meta.textContent = `${updatedCategory} · ${target.ownerName} · ${statusLabel}`;
      }
    }
    showToast("Kategori güncellendi");
  } catch (error) {
    select.value = prevCategory;
    showToast(error.message);
  } finally {
    select.disabled = false;
  }
});

document.querySelector("#adminPhotos").addEventListener("click", async event => {
  if (event.target.closest("[data-photo-category-select]") || event.target.closest("[data-copy-id]")) return;
  const filterBtn = event.target.closest("[data-photo-filter]");
  if (filterBtn) {
    photoFilterStatus = filterBtn.dataset.photoFilter || "all";
    photoSectionLimits.pending = PHOTO_PAGE_SIZE;
    photoSectionLimits.approved = PHOTO_PAGE_SIZE;
    photoSectionLimits.removed = PHOTO_PAGE_SIZE;
    renderPhotosTab();
    return;
  }
  const loadMoreBtn = event.target.closest("[data-load-more-section]");
  if (loadMoreBtn) {
    appendMorePhotos(loadMoreBtn.dataset.loadMoreSection);
    return;
  }
  const button = event.target.closest("[data-photo-action]");
  if (button) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const action = button.dataset.photoAction;
      const photoId = button.dataset.id;
      const endpoint = `/api/admin/photos/${photoId}/${action}`;
      await api(endpoint, { method: "POST" });
      const target = (currentAdminData?.photos || []).find(item => item.id === photoId);
      if (target) {
        if (action === "reject") {
          target.status = "rejected";
        } else if (action === "remove") {
          target.status = "removed";
          target.adminRemoved = true;
          if (currentAdminData) {
            currentAdminData.photoReports = (currentAdminData.photoReports || []).filter(r => r.photoId !== photoId);
            dirtyAdminTabs.add("photoReports");
          }
        } else {
          target.status = "approved";
          target.adminRemoved = false;
        }
        updateAdminCounts();
        renderPhotosTab();
      } else {
        await loadData();
      }
      const messages = {
        approve: "Görsel yayınlandı",
        restore: "Görsel tekrar yayına alındı",
        remove: "Görsel yayından kaldırıldı",
        reject: "Görsel reddedildi"
      };
      showToast(messages[action] || "İşlem tamamlandı");
    } catch (error) {
      button.disabled = false;
      showToast(error.message);
    }
    return;
  }
  const row = event.target.closest("[data-photo-id]");
  if (!row) return;
  const photo = currentAdminData?.photos.find(item => item.id === row.dataset.photoId);
  if (!photo) return;
  window.PixelPhotoModal.open(photo, {
    showToast,
    canEditCategoryOnly: true,
    onUpdate: () => loadData()
  });
});

document.querySelector("#adminPhotos").addEventListener("keydown", event => {
  if (!["Enter", " "].includes(event.key)) return;
  if (!event.target.classList.contains("photo-admin-row")) return;
  event.preventDefault();
  event.target.click();
});

document.querySelector("#adminComments").addEventListener("input", event => {
  if (event.target.id !== "adminPublishedCommentSearch") return;
  const value = event.target.value;
  clearTimeout(publishedCommentSearchTimer);
  publishedCommentSearchTimer = setTimeout(() => {
    publishedCommentSearchQuery = value;
    publishedCommentLimit = COMMENT_PAGE_SIZE;
    const { approved } = getGroupedComments();
    renderPublishedCommentsList(approved);
  }, 120);
});

document.querySelector("#adminComments").addEventListener("click", async event => {
  const loadMoreBtn = event.target.closest("[data-load-more-comments]");
  if (loadMoreBtn) {
    publishedCommentLimit += COMMENT_PAGE_SIZE;
    const { approved } = getGroupedComments();
    renderPublishedCommentsList(approved);
    return;
  }
  const button = event.target.closest("[data-comment-action]");
  if (!button) return;
  if (button.disabled) return;
  button.disabled = true;
  const action = button.dataset.commentAction;
  try {
    await api(`/api/admin/comments/${encodeURIComponent(button.dataset.id)}/${action}`, { method: "POST" });
    await loadData();
    const messages = {
      approve: "Yorum onaylandı",
      reject: "Yorum reddedildi",
      remove: "Yorum kaldırıldı",
      "resolve-reports": "Yorum şikayeti çözüldü"
    };
    showToast(messages[action] || "İşlem tamamlandı");
  } catch (error) {
    button.disabled = false;
    showToast(error.message);
  }
});

document.querySelector("#adminMembers").addEventListener("input", event => {
  if (event.target.id !== "adminMemberSearch") return;
  const value = event.target.value;
  clearTimeout(memberSearchTimer);
  memberSearchTimer = setTimeout(() => {
    memberSearchQuery = value;
    renderMembersTab();
  }, 120);
});

document.querySelector("#adminMembers").addEventListener("click", async event => {
  const messageButton = event.target.closest("[data-message-user]");
  if (messageButton) {
    openAdminChatWith(messageButton.dataset.messageUser);
    return;
  }
  const profileButton = event.target.closest("[data-open-profile]");
  if (profileButton) {
    window.open(`/profile.html?u=${encodeURIComponent(profileButton.dataset.openProfile)}`, "_blank", "noopener");
    return;
  }
  const button = event.target.closest("[data-ban-action]");
  if (!button) return;
  try {
    await api(`/api/admin/users/${button.dataset.id}/${button.dataset.banAction}`, { method:"POST" });
    await loadData();
    showToast(button.dataset.banAction === "block" ? "Kullanıcı engellendi" : "Engel kaldırıldı");
  } catch (error) { showToast(error.message); }
});

document.querySelector("#adminPhotoReports").addEventListener("click", async event => {
  if (event.target.closest("[data-copy-id]")) return;
  const button = event.target.closest("[data-photo-report-action]");
  if (button) {
    try {
      await api(`/api/admin/photo-reports/${button.dataset.id}/${button.dataset.photoReportAction}`, { method:"POST" });
      await loadData();
      showToast(button.dataset.photoReportAction === "remove" ? "Fotoğraf kaldırıldı" : "Şikayet çözüldü");
    } catch (error) { showToast(error.message); }
    return;
  }
  const row = event.target.closest("[data-photo-id]");
  if (!row) return;
  const photo = currentAdminData?.photos.find(item => item.id === row.dataset.photoId);
  if (!photo) return;
  window.PixelPhotoModal.open(photo, {
    showToast,
    canEditCategoryOnly: true,
    onUpdate: () => loadData()
  });
});

document.querySelector("#adminPhotoReports").addEventListener("keydown", event => {
  if (!["Enter", " "].includes(event.key)) return;
  if (!event.target.classList.contains("photo-admin-row")) return;
  event.preventDefault();
  event.target.click();
});

document.querySelector("#adminProfileReports").addEventListener("click", async event => {
  const button = event.target.closest("[data-profile-report-action]");
  if (!button) return;
  try {
    await api(`/api/admin/profile-reports/${button.dataset.id}/${button.dataset.profileReportAction}`, { method:"POST" });
    await loadData();
    showToast(button.dataset.profileReportAction === "block" ? "Profil engellendi" : "Şikayet çözüldü");
  } catch (error) { showToast(error.message); }
});

document.querySelector("#autoApproveToggle")?.addEventListener("click", () => {
  openDevPasswordModal();
});

document.querySelectorAll("[data-close-dev-modal]").forEach(el => {
  el.addEventListener("click", () => closeDevPasswordModal());
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    const modal = document.querySelector("#devPasswordModal");
    if (modal && modal.classList.contains("open")) {
      closeDevPasswordModal();
    }
  }
});

document.querySelector("#devPasswordForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const input = document.querySelector("#devPasswordInput");
  const errorEl = document.querySelector("#devPasswordError");
  const submitBtn = document.querySelector("#devPasswordSubmit");
  const password = input ? input.value : "";
  if (!password) {
    if (errorEl) errorEl.textContent = "Lütfen geliştirici şifresini girin.";
    return;
  }
  if (errorEl) errorEl.textContent = "";
  if (submitBtn) submitBtn.disabled = true;
  try {
    const nextEnabled = !autoApproveEnabled;
    const data = await api("/api/admin/auto-approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, enabled: nextEnabled })
    });
    autoApproveEnabled = Boolean(data.autoApprove);
    renderAutoApproveButton();
    closeDevPasswordModal();
    showToast(autoApproveEnabled ? "Otomatik onay modu açıldı" : "Otomatik onay modu kapatıldı");
  } catch (error) {
    if (errorEl) errorEl.textContent = error.message || "Geliştirici şifresi hatalı.";
    if (input) {
      input.focus();
      input.select();
    }
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

document.querySelector("#adminLogout").addEventListener("click", async () => {
  try {
    await api("/api/admin/logout", { method:"POST" });
  } finally {
    window.close();
    window.location.replace("/");
  }
});

checkAdmin().then(ok => {
  if (ok) return loadData().catch(error => showToast(error.message));
});
