let profileData = null;
let sessionUser = null;
let selectedAvatar = "";
let selectedBanner = "";
let selectedAvatarOriginal = "";
let selectedBannerOriginal = "";
let avatarChanged = false;
let bannerChanged = false;
let avatarCropper = null;
let bannerCropper = null;
const params = new URLSearchParams(window.location.search);
let username = params.get("u");
let activeProfileTab = params.get("tab") || "uploaded";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;" }[char]));
}

function formatProfileDate(timestamp) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return `${String(date.getDate()).padStart(2,"0")}.${String(date.getMonth()+1).padStart(2,"0")}.${date.getFullYear()}`;
}

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "İşlem gerçekleştirilemedi.");
  return data;
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 1800);
}

async function loadProfile() {
  if (!username) {
    window.location.replace("/");
    return;
  }
  try {
    profileData = await api(`/api/users/${encodeURIComponent(username)}`);
  } catch (error) {
    document.querySelector("#manageUploadsTab").classList.add("hidden");
    document.querySelector("#editProfileTab").classList.add("hidden");
    document.querySelector("#accountProfileTab").classList.add("hidden");
    document.querySelector("#followButton").classList.add("hidden");
    document.querySelector("#reportProfileButton").classList.add("hidden");
    document.querySelector("#profileName").textContent = "Kullanıcı bulunamadı";
    document.querySelector("#profileUsername").textContent = "";
    document.querySelector("#profileBio").textContent = error.message;
    showToast(error.message);
    return;
  }
  const user = profileData.user;
  document.title = `${user.name} — Pixel Stock`;
  document.querySelector("#profileName").textContent = user.showName === false ? "" : user.name;
  document.querySelector("#profileUsername").textContent = `@${user.username}`;
  document.querySelector("#profileBio").textContent = user.bio || "Henüz biyografi eklenmemiş.";
  const banner = document.querySelector("#profileBanner");
  const bannerImage = document.querySelector("#profileBannerImage");
  if (user.banner) {
    bannerImage.onload = () => applyBannerContrast(user.banner);
    bannerImage.onerror = () => {
      bannerImage.removeAttribute("src");
      applyBannerContrast("");
    };
    bannerImage.src = user.banner;
  } else {
    bannerImage.removeAttribute("src");
    applyBannerContrast("");
  }
  banner.style.background = "linear-gradient(135deg,#082a43,#3aa6b9)";
  const avatar = document.querySelector("#profileAvatar");
  avatar.innerHTML = user.avatar ? `<img src="${user.avatar}" alt="" />` : escapeHtml(user.name.charAt(0).toUpperCase());
  document.querySelector("#manageUploadsTab").classList.toggle("hidden", !profileData.isOwner);
  document.querySelector("#editProfileTab").classList.toggle("hidden", !profileData.isOwner);
  document.querySelector("#accountProfileTab").classList.toggle("hidden", !profileData.isOwner);
  document.querySelector("#reportProfileButton").classList.toggle("hidden", profileData.isOwner);
  const followButton = document.querySelector("#followButton");
  followButton.classList.toggle("hidden", profileData.isOwner);
  followButton.textContent = profileData.following ? "Takip Ediliyor" : "Takip Et";
  document.querySelector("#uploadedCount").textContent = profileData.uploaded.length;
  document.querySelector("#savedCount").textContent = profileData.saved.length;
  const followerCount = Number(user.followerCount) || (profileData.followerUsers || []).length;
  const followingCount = Number(user.followingCount) || (profileData.followingUsers || []).length;
  document.querySelector("#followerCount").textContent = followerCount;
  document.querySelector("#followingCount").textContent = followingCount;
  document.querySelector("#followingTabCount").textContent = followingCount;
  document.querySelector("#manageUploadsCount").textContent = (profileData.allUploads || []).length;
  renderGrid("uploadedGrid", profileData.uploaded, true);
  renderGrid("savedGrid", profileData.saved, false);
  renderFollowUsers("followingList", profileData.followingUsers || [], "Henüz kimseyi takip etmiyor.");
  renderFollowUsers("followersModalList", profileData.followerUsers || [], "Henüz takipçisi bulunmuyor.");
  if (profileData.isOwner) {
    renderManageUploads(profileData.allUploads || []);
    fillProfileEditForm();
    fillAccountForm();
  }
  setProfileTab(activeProfileTab, { updateUrl: false });
}

function fillProfileEditForm() {
  if (!profileData?.user) return;
  const form = document.querySelector("#profileForm");
  form.elements.name.value = profileData.user.name;
  form.elements.username.value = profileData.user.username;
  form.elements.bio.value = profileData.user.bio || "";
  form.elements.savedPublic.checked = profileData.user.savedPublic;
  form.elements.showName.checked = profileData.user.showName !== false;
  selectedAvatar = "";
  selectedBanner = "";
  selectedAvatarOriginal = "";
  selectedBannerOriginal = "";
  avatarChanged = false;
  bannerChanged = false;
  form.elements.avatar.value = "";
  form.elements.banner.value = "";
  renderImageHistory("avatarHistory", profileData.user.avatarHistory || [], "avatar");
  renderImageHistory("bannerHistory", profileData.user.bannerHistory || [], "banner");
}

function fillAccountForm() {
  if (!profileData?.user) return;
  const form = document.querySelector("#accountForm");
  if (!form) return;
  form.elements.email.value = profileData.user.email || "";
  form.elements.username.value = profileData.user.username || "";
  form.elements.password.value = "";
  const errEl = document.querySelector("#accountError");
  if (errEl) errEl.textContent = "";
}

function setProfileTab(tab, options = {}) {
  const allowed = profileData?.isOwner
    ? ["uploaded", "saved", "following", "manage", "edit", "account"]
    : ["uploaded", "saved", "following"];
  const nextTab = allowed.includes(tab) ? tab : "uploaded";
  activeProfileTab = nextTab;
  document.querySelectorAll("[data-profile-tab]").forEach(item => {
    item.classList.toggle("active", item.dataset.profileTab === nextTab);
  });
  document.querySelector("#uploadedGrid").classList.toggle("hidden", nextTab !== "uploaded");
  document.querySelector("#savedGrid").classList.toggle("hidden", nextTab !== "saved");
  document.querySelector("#followingPanel").classList.toggle("hidden", nextTab !== "following");
  document.querySelector("#manageUploadsPanel").classList.toggle("hidden", nextTab !== "manage");
  document.querySelector("#editPanel").classList.toggle("hidden", nextTab !== "edit");
  document.querySelector("#accountPanel").classList.toggle("hidden", nextTab !== "account");
  if (nextTab === "edit") fillProfileEditForm();
  if (nextTab === "account") fillAccountForm();
  if (options.updateUrl !== false) {
    const url = new URL(window.location.href);
    if (nextTab === "uploaded") url.searchParams.delete("tab");
    else url.searchParams.set("tab", nextTab);
    window.history.replaceState({}, "", url.pathname + url.search);
  }
}

function renderFollowUsers(containerId, users, emptyMessage) {
  const container = document.querySelector(`#${containerId}`);
  if (!container) return;
  if (!users.length) {
    container.innerHTML = `<p class="follow-empty">${escapeHtml(emptyMessage)}</p>`;
    return;
  }
  container.innerHTML = users.map(item => {
    const displayName = item.showName === false ? `@${item.username}` : (item.name || `@${item.username}`);
    const initial = escapeHtml(String(item.name || item.username || "?").trim().charAt(0).toUpperCase());
    const avatarHtml = item.avatar
      ? `<img src="${escapeHtml(item.avatar)}" alt="" loading="lazy" decoding="async" />`
      : initial;
    return `
      <a class="follow-user-card" href="/profile.html?u=${encodeURIComponent(item.username)}">
        <span class="follow-user-avatar">${avatarHtml}</span>
        <span class="follow-user-meta">
          <strong>${escapeHtml(displayName)}</strong>
          <span>@${escapeHtml(item.username)}</span>
          ${item.bio ? `<small>${escapeHtml(item.bio)}</small>` : ""}
        </span>
      </a>`;
  }).join("");
}

function renderManageUploads(photos) {
  const container = document.querySelector("#manageUploadsList");
  if (!container) return;
  if (!photos.length) {
    container.innerHTML = `<p class="empty-state">Henüz yüklediğiniz fotoğraf bulunmuyor.</p>`;
    return;
  }
  const statusLabels = {
    approved: "Yayında",
    removed: "Yayından kaldırıldı",
    pending: "Onay bekliyor",
    rejected: "Reddedildi"
  };
  container.innerHTML = photos.map(photo => {
    const isApproved = photo.status === "approved";
    const isRemovedByOwner = photo.status === "removed" && !photo.adminRemoved;
    const statusText = photo.adminRemoved ? "Admin tarafından kaldırıldı" : (statusLabels[photo.status] || photo.status);
    let actionHtml = "";
    if (isApproved) {
      actionHtml = `<button class="upload-publish-btn is-published" type="button" data-publish-id="${photo.id}" data-published="true">Yayından Kaldır</button>`;
    } else if (isRemovedByOwner) {
      actionHtml = `<button class="upload-publish-btn is-removed" type="button" data-publish-id="${photo.id}" data-published="false">Yayına Al</button>`;
    }
    return `
      <article class="upload-list-row" data-photo-id="${photo.id}">
        <img src="${escapeHtml(photo.thumbUrl || photo.image)}" alt="${escapeHtml(photo.title)}" loading="lazy" decoding="async" />
        <div class="upload-list-info">
          <h3>${escapeHtml(photo.title)}</h3>
          <p>${escapeHtml(photo.category)} · ${formatProfileDate(photo.createdAt)} · <span class="upload-status status-${photo.status}">${statusText}</span></p>
        </div>
        <div class="upload-list-actions">
          <button class="upload-edit-btn" type="button" data-edit-id="${photo.id}">Düzenle</button>
          ${actionHtml}
        </div>
      </article>`;
  }).join("");
}

function renderProfileCardAuthor(photo) {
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

function renderGrid(id, photos, ownerGrid) {
  document.querySelector(`#${id}`).innerHTML = photos.length ? photos.map(photo => `
    <article class="profile-card" data-photo-id="${photo.id}" tabindex="0">
      <img src="${escapeHtml(photo.thumbUrl || photo.image)}" alt="${escapeHtml(photo.title)}" loading="lazy" decoding="async" />
      ${ownerGrid && profileData.isOwner ? `<button class="visibility-button" type="button" data-visibility="${photo.id}" data-visible="${photo.profileVisible !== false}">${photo.profileVisible !== false ? "Gizle" : "Göster"}</button>` : ""}
      <div class="profile-card-info"><strong>${escapeHtml(photo.title)}</strong><time>${formatProfileDate(photo.createdAt)}</time>${renderProfileCardAuthor(photo)}</div>
    </article>`).join("") : `<p class="empty-state">Bu bölümde görsel bulunmuyor.</p>`;
}

document.querySelectorAll("[data-profile-tab]").forEach(button => button.addEventListener("click", () => {
  setProfileTab(button.dataset.profileTab);
}));

document.querySelector("#manageUploadsList")?.addEventListener("click", async event => {
  const editButton = event.target.closest("[data-edit-id]");
  if (editButton) {
    const photo = (profileData?.allUploads || []).find(item => item.id === editButton.dataset.editId);
    if (photo) {
      window.PixelPhotoModal.openEdit(photo, {
        showToast,
        onUpdate: () => loadProfile()
      });
    }
    return;
  }
  const button = event.target.closest("[data-publish-id]");
  if (button) {
    const isPublished = button.dataset.published === "true";
    button.disabled = true;
    try {
      const data = await api(`/api/photos/${button.dataset.publishId}/publish`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ published: !isPublished })
      });
      await loadProfile();
      showToast(data.published ? "Fotoğraf yayına alındı" : "Fotoğraf yayından kaldırıldı");
    } catch (error) {
      button.disabled = false;
      showToast(error.message);
    }
    return;
  }
  const row = event.target.closest("[data-photo-id]");
  if (!row) return;
  const photo = (profileData?.allUploads || []).find(item => item.id === row.dataset.photoId);
  if (photo) openProfilePhoto(photo);
});

document.querySelector("#uploadedGrid").addEventListener("click", async event => {
  const button = event.target.closest("[data-visibility]");
  if (!button) return;
  const visible = button.dataset.visible === "true";
  try {
    await api(`/api/photos/${button.dataset.visibility}/visibility`, { method:"PUT", headers:{ "Content-Type":"application/json" }, body:JSON.stringify({ visible:!visible }) });
    await loadProfile();
    showToast(visible ? "Profilde gizlendi" : "Profilde gösteriliyor");
  } catch (error) { showToast(error.message); }
});

avatarCropper = window.PixelCrop.create(document.querySelector("#avatarCropEditor"), {
  type: "avatar",
  onChange: value => {
    selectedAvatar = value;
    avatarChanged = true;
  }
});
bannerCropper = window.PixelCrop.create(document.querySelector("#bannerCropEditor"), {
  type: "banner",
  onChange: value => {
    selectedBanner = value;
    bannerChanged = true;
  }
});

document.querySelector("#profileForm").elements.avatar.addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const original = await window.PixelCrop.normalizeFile(file, 1600);
    selectedAvatarOriginal = original;
    avatarChanged = true;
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
    bannerChanged = true;
    bannerCropper.setSource(original);
  } catch (error) {
    showToast(error.message || "Görsel okunamadı.");
  }
});

function renderImageHistory(containerId, images, type) {
  const container = document.querySelector(`#${containerId}`);
  const current = type === "avatar" ? (selectedAvatarOriginal || images[0] || "") : (selectedBannerOriginal || images[0] || "");
  container.innerHTML = `<span>${type === "avatar" ? "Önceden yüklenen profiller" : "Önceden yüklenen bannerlar"}</span>` +
    (images.length ? images.map((image, index) => `
      <div class="history-item">
        <button class="history-image ${image === current ? "selected" : ""}" type="button" data-history-type="${type}" data-history-index="${index}" aria-label="Görseli seç">
          <img src="${image}" alt="" loading="lazy" decoding="async" />
        </button>
        <button class="history-delete" type="button" data-history-delete-type="${type}" data-history-delete-index="${index}" aria-label="Görseli geçmişten sil" title="Sil">×</button>
      </div>`).join("") : `<small>Henüz görsel yok</small>`);
  container.querySelectorAll("[data-history-index]").forEach(button => {
    button.addEventListener("click", () => {
      const image = images[Number(button.dataset.historyIndex)];
      if (button.dataset.historyType === "avatar") {
        selectedAvatarOriginal = image;
        avatarChanged = true;
        avatarCropper.setSource(image);
      } else {
        selectedBannerOriginal = image;
        bannerChanged = true;
        bannerCropper.setSource(image);
      }
      container.querySelectorAll(".history-image").forEach(item => item.classList.remove("selected"));
      button.classList.add("selected");
    });
  });
  container.querySelectorAll("[data-history-delete-index]").forEach(button => {
    button.addEventListener("click", async event => {
      event.stopPropagation();
      const deleteType = button.dataset.historyDeleteType;
      const deleteIndex = Number(button.dataset.historyDeleteIndex);
      const removedImage = images[deleteIndex];
      button.disabled = true;
      try {
        const data = await api("/api/profile/history", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: deleteType, index: deleteIndex })
        });
        profileData.user = data.user;
        if (deleteType === "avatar" && selectedAvatarOriginal === removedImage) {
          selectedAvatarOriginal = "";
          selectedAvatar = "";
          avatarChanged = false;
          document.querySelector("#avatarCropEditor")?.classList.add("hidden");
        }
        if (deleteType === "banner" && selectedBannerOriginal === removedImage) {
          selectedBannerOriginal = "";
          selectedBanner = "";
          bannerChanged = false;
          document.querySelector("#bannerCropEditor")?.classList.add("hidden");
        }
        renderImageHistory(
          deleteType === "avatar" ? "avatarHistory" : "bannerHistory",
          deleteType === "avatar" ? (data.user.avatarHistory || []) : (data.user.bannerHistory || []),
          deleteType
        );
        showToast("Görsel geçmişten silindi");
      } catch (error) {
        button.disabled = false;
        showToast(error.message);
      }
    });
  });
}

function openModal(id) {
  document.querySelector(`#${id}`).classList.add("open");
  document.body.style.overflow = "hidden";
}
function closeModal(id) {
  document.querySelector(`#${id}`).classList.remove("open");
  if (!document.querySelector(".modal.open")) {
    document.body.style.overflow = "";
  }
}
document.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => closeModal(button.dataset.close)));
document.addEventListener("keydown", event => {
  if (event.key === "Escape") document.querySelectorAll(".modal.open").forEach(modal => closeModal(modal.id));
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
  body.savedPublic = form.elements.savedPublic.checked;
  body.showName = form.elements.showName.checked;
  if (avatarChanged && selectedAvatar) {
    body.avatar = selectedAvatar;
    if (selectedAvatarOriginal) body.avatarOriginal = selectedAvatarOriginal;
  }
  if (bannerChanged && selectedBanner) {
    body.banner = selectedBanner;
    if (selectedBannerOriginal) body.bannerOriginal = selectedBannerOriginal;
  }
  try {
    const data = await api("/api/profile", { method:"PUT", headers:{ "Content-Type":"application/json" }, body:JSON.stringify(body) });
    username = data.user.username;
    const url = new URL(window.location.href);
    url.searchParams.set("u", username);
    window.history.replaceState({}, "", url.pathname + url.search);
    document.querySelector("#avatarCropEditor").classList.add("hidden");
    document.querySelector("#bannerCropEditor").classList.add("hidden");
    await loadProfile();
    showToast("Profil güncellendi");
  } catch (error) { showToast(error.message); }
});

document.querySelector("#accountForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const errEl = document.querySelector("#accountError");
  errEl.textContent = "";
  try {
    const data = await api("/api/account", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: form.elements.email.value,
        username: form.elements.username.value,
        password: form.elements.password.value
      })
    });
    form.elements.password.value = "";
    username = data.user.username;
    const url = new URL(window.location.href);
    url.searchParams.set("u", username);
    window.history.replaceState({}, "", url.pathname + url.search);
    await loadProfile();
    showToast("Hesap bilgileri güncellendi");
  } catch (error) {
    errEl.textContent = error.message;
  }
});

document.querySelector("#deleteConfirm")?.addEventListener("change", event => {
  document.querySelector("#deleteAccount").disabled = !event.currentTarget.checked;
});

document.querySelector("#deleteAccount")?.addEventListener("click", async () => {
  if (!document.querySelector("#deleteConfirm").checked) return;
  if (!window.confirm("Hesabınızdaki tüm veriler silinecektir, onaylıyor musunuz?")) return;
  try {
    await api("/api/account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true })
    });
    window.location.replace("/");
  } catch (error) {
    showToast(error.message);
  }
});

function applyBannerContrast(source) {
  const info = document.querySelector(".profile-info");
  info.classList.remove("banner-light", "banner-dark");
  if (!source) {
    info.classList.add("banner-dark");
    return;
  }
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.onload = () => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 20;
      canvas.height = 20;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0, 20, 20);
      const pixels = context.getImageData(0, 0, 20, 20).data;
      let luminance = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        luminance += (pixels[i] * 299 + pixels[i + 1] * 587 + pixels[i + 2] * 114) / 1000;
      }
      luminance /= pixels.length / 4;
      info.classList.add(luminance < 145 ? "banner-dark" : "banner-light");
    } catch {
      info.classList.add("banner-dark");
    }
  };
  image.src = source;
}

document.querySelector("#followingStatButton")?.addEventListener("click", () => {
  setProfileTab("following");
  document.querySelector("#followingPanel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
});

document.querySelector("#followersStatButton")?.addEventListener("click", () => {
  if (!profileData) return;
  renderFollowUsers("followersModalList", profileData.followerUsers || [], "Henüz takipçisi bulunmuyor.");
  openModal("followersModal");
});

document.querySelector("#followButton").addEventListener("click", async () => {
  if (!profileData) return;
  try {
    const data = await api(`/api/users/${profileData.user.id}/follow`, { method:"POST" });
    profileData.following = data.following;
    document.querySelector("#followButton").textContent = data.following ? "Takip Ediliyor" : "Takip Et";
    if (typeof data.followerCount === "number") {
      profileData.user.followerCount = data.followerCount;
      document.querySelector("#followerCount").textContent = data.followerCount;
    }
    showToast(data.following ? "Takip edilmeye başlandı" : "Takipten çıkıldı");
    void loadProfile();
  } catch (error) { showToast(error.message); }
});

document.querySelector("#reportProfileButton").addEventListener("click", async () => {
  if (!profileData) return;
  const reason = window.prompt("Profili neden şikayet ediyorsunuz?");
  if (!reason) return;
  try {
    await api(`/api/users/${encodeURIComponent(profileData.user.id)}/report`, {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({ reason })
    });
    showToast("Profil şikayeti alındı");
  } catch (error) { showToast(error.message); }
});

document.querySelector("#uploadedGrid").addEventListener("click", event => {
  if (event.target.closest("[data-visibility], .card-author")) return;
  const card = event.target.closest("[data-photo-id]");
  if (!card) return;
  const photo = profileData.uploaded.find(item => item.id === card.dataset.photoId);
  openProfilePhoto(photo);
});
document.querySelector("#savedGrid").addEventListener("click", event => {
  if (event.target.closest(".card-author")) return;
  const card = event.target.closest("[data-photo-id]");
  if (!card) return;
  const photo = profileData.saved.find(item => item.id === card.dataset.photoId);
  openProfilePhoto(photo);
});

document.querySelectorAll("#uploadedGrid, #savedGrid").forEach(grid => {
  grid.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target.classList.contains("profile-card")) {
      event.preventDefault();
      event.target.click();
    }
  });
});

function openProfilePhoto(photo) {
  if (!photo) return;
  window.PixelPhotoModal.open(photo, {
    showToast,
    canEdit: Boolean(profileData?.isOwner && photo.ownerId === profileData.user?.id),
    onUpdate: updated => {
      if (!profileData || !updated) return;
      [...(profileData.uploaded || []), ...(profileData.saved || []), ...(profileData.allUploads || [])].forEach(item => {
        if (item.id === updated.id) {
          item.title = updated.title;
          item.category = updated.category;
          item.description = updated.description;
          item.liked = updated.liked;
          item.likeCount = updated.likeCount;
          item.saved = updated.saved;
          item.comments = updated.comments;
        }
      });
      renderGrid("uploadedGrid", profileData.uploaded, true);
      renderGrid("savedGrid", profileData.saved, false);
      if (profileData.isOwner) renderManageUploads(profileData.allUploads || []);
    }
  });
}

function syncMobileUploadFab() {
  const fab = document.querySelector("#mobileUploadFab");
  if (!fab) return;
  fab.classList.toggle("hidden", !sessionUser);
}

async function refreshProfileSession() {
  try {
    const data = await api("/api/session", { credentials: "same-origin" });
    sessionUser = data.user || null;
  } catch {
    sessionUser = null;
  }
  syncMobileUploadFab();
}

document.querySelector("#mobileUploadFab")?.addEventListener("click", event => {
  if (!sessionUser) {
    event.preventDefault();
    window.location.href = "/?auth=login";
  }
});

loadProfile();
refreshProfileSession();

window.addEventListener("pageshow", () => {
  refreshProfileSession();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshProfileSession();
});
