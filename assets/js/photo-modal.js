(() => {
  const PHOTO_CATEGORIES = ["Doğa", "Plaj", "Şehir", "Sokak", "Portre", "Mimari", "Teknoloji", "Seyahat"];
  let activePhoto = null;
  let activeOptions = {};
  let editTargetPhoto = null;
  let editOptions = {};
  let editCategoryOnly = false;
  let reportTarget = { type: "photo", commentId: null };
  let replyTarget = null;
  let mounted = false;
  let fullLoadToken = 0;

  const PHOTO_REPORT_REASONS = [
    "Uygunsuz içerik",
    "Telif hakkı ihlali",
    "Spam veya yanıltıcı",
    "Diğer"
  ];
  const COMMENT_REPORT_REASONS = [
    "Uygunsuz içerik veya hakaret",
    "Spam veya reklam",
    "Taciz veya nefret söylemi",
    "Diğer"
  ];

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    }[char]));
  }

  function formatDate(timestamp) {
    if (!timestamp) return "";
    const date = new Date(timestamp);
    return `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}.${date.getFullYear()}`;
  }

  function showToast(message) {
    if (typeof activeOptions.showToast === "function") {
      activeOptions.showToast(message);
      return;
    }
    let toast = document.querySelector("#toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "toast";
      toast.className = "toast";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
  }

  async function apiRequest(url, options = {}) {
    const response = await fetch(url, { credentials: "same-origin", ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || "İşlem gerçekleştirilemedi.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function updateCardWidthFromImage(imageEl) {
    const card = document.querySelector("#ppmImageModal .image-card");
    if (!card || !imageEl || !imageEl.naturalWidth || !imageEl.naturalHeight) return;
    const maxW = Math.min(960, window.innerWidth * 0.92);
    const maxH = window.innerHeight * 0.70;
    const ratio = imageEl.naturalWidth / imageEl.naturalHeight;
    const fittedWidth = Math.min(maxW, maxH * ratio);
    const targetWidth = Math.round(Math.max(Math.min(280, maxW), fittedWidth));
    card.style.setProperty("--ppm-card-width", `${targetWidth}px`);
  }

  function setModalState(modalId, isOpen) {
    const modal = document.querySelector(`#${modalId}`);
    if (!modal) return;
    modal.classList.toggle("open", isOpen);
    modal.setAttribute("aria-hidden", isOpen ? "false" : "true");
    if (modalId === "ppmImageModal" && !isOpen) {
      fullLoadToken += 1;
      const img = document.querySelector("#ppmModalImage");
      if (img) {
        img.removeAttribute("src");
        delete img.dataset.photoId;
      }
      const card = modal.querySelector(".image-card");
      if (card) card.style.removeProperty("--ppm-card-width");
      activePhoto = null;
      clearReplyTarget();
    }
    if (modalId === "ppmEditModal" && !isOpen) {
      editTargetPhoto = null;
      editOptions = {};
      editCategoryOnly = false;
    }
    if (document.querySelector(".modal.open, .ppm-modal.open")) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
  }

  function buildUserChip({ avatar, username, name, profileUrl, isAdmin, className = "" }) {
    const label = isAdmin
      ? "Pixel Stock"
      : username ? `@${username}` : (name || "Sistem");
    const initial = escapeHtml(String(name || username || "S").trim().charAt(0).toUpperCase());
    const avatarSrc = isAdmin ? "/assets/favicon.svg" : avatar;
    const avatarHtml = `<span class="ppm-user-avatar ${isAdmin ? "is-admin-avatar" : ""}">${
      avatarSrc
        ? `<img src="${escapeHtml(avatarSrc)}" alt="" loading="lazy" decoding="async" />`
        : initial
    }</span>`;
    const inner = `${avatarHtml}<span class="ppm-user-name">${escapeHtml(label)}</span>`;
    if (profileUrl) {
      return `<a class="ppm-user-link ${className}" href="${escapeHtml(profileUrl)}">${inner}</a>`;
    }
    return `<span class="ppm-user-link is-static ${className}">${inner}</span>`;
  }

  function setReplyTarget(target) {
    replyTarget = target && target.id
      ? { id: String(target.id), authorLabel: String(target.authorLabel || "Kullanıcı") }
      : null;
    const banner = document.querySelector("#ppmReplyBanner");
    const bannerText = document.querySelector("#ppmReplyBannerText");
    const input = document.querySelector('#ppmCommentForm input[name="text"]');
    if (banner && bannerText) {
      if (replyTarget) {
        bannerText.innerHTML = `<strong>${escapeHtml(replyTarget.authorLabel)}</strong> yorumuna yanıt veriliyor`;
        banner.classList.remove("hidden");
      } else {
        bannerText.textContent = "";
        banner.classList.add("hidden");
      }
    }
    if (input) {
      input.placeholder = replyTarget ? "Yanıt yaz..." : "Yorum yaz...";
      if (replyTarget) input.focus();
    }
  }

  function clearReplyTarget() {
    setReplyTarget(null);
  }

  function renderSingleComment(comment, { allowReply = true, isReply = false } = {}) {
    const isAdmin = Boolean(comment.isAdmin || comment.userId === "admin");
    const profileUrl = !isAdmin && (comment.profileUrl || comment.username)
      ? (comment.profileUrl || `/profile.html?u=${encodeURIComponent(comment.username)}`)
      : "";
    const authorLabel = isAdmin
      ? "Pixel Stock"
      : comment.username ? `@${comment.username}` : (comment.name || "Kullanıcı");
    const authorHtml = buildUserChip({
      avatar: comment.avatar || "",
      username: comment.username || "",
      name: comment.name || comment.username || "",
      profileUrl,
      isAdmin,
      className: "ppm-comment-author"
    });
    const replyBtnHtml = allowReply
      ? `<button class="comment-reply-btn" type="button" data-reply-comment="${escapeHtml(comment.id)}" data-reply-author="${escapeHtml(authorLabel)}" aria-label="Yorumu yanıtla">Yanıtla</button>`
      : "";
    return `
      <div class="comment-head">
        ${authorHtml}
        <div class="comment-head-actions">
          ${replyBtnHtml}
          <button class="comment-report-btn" type="button" data-report-comment="${escapeHtml(comment.id)}" aria-label="Yorumu şikayet et">Şikayet Et</button>
        </div>
      </div>
      <p>${escapeHtml(comment.text)}</p>`;
  }

  function renderComments(comments) {
    const list = Array.isArray(comments) ? comments : [];
    const container = document.querySelector("#ppmPhotoComments");
    if (!container) return;
    const topLevel = [];
    const repliesByParent = new Map();
    list.forEach(comment => {
      if (comment.parentId) {
        const bucket = repliesByParent.get(comment.parentId) || [];
        bucket.push(comment);
        repliesByParent.set(comment.parentId, bucket);
      } else {
        topLevel.push(comment);
      }
    });
    container.innerHTML = topLevel.length
      ? topLevel.map(comment => {
          const replies = repliesByParent.get(comment.id) || [];
          const repliesHtml = replies.length
            ? `<div class="comment-replies">${replies.map(reply =>
                `<article class="comment comment-reply">${renderSingleComment(reply, { allowReply: false, isReply: true })}</article>`
              ).join("")}</div>`
            : "";
          return `<article class="comment">${renderSingleComment(comment, { allowReply: true, isReply: false })}${repliesHtml}</article>`;
        }).join("")
      : `<p class="comment-empty">Henüz yorum yapılmamış.</p>`;
  }

  function syncModalUi() {
    if (!activePhoto) return;
    const img = document.querySelector("#ppmModalImage");
    const thumbUrl = activePhoto.thumbUrl || activePhoto.image || "";
    const fullUrl = activePhoto.imageUrl || activePhoto.image || "";
    if (img.dataset.photoId !== String(activePhoto.id)) {
      img.dataset.photoId = String(activePhoto.id);
      const loadToken = ++fullLoadToken;
      img.onload = () => updateCardWidthFromImage(img);
      img.src = thumbUrl;
      img.alt = activePhoto.title || "";
      if (img.complete && img.naturalWidth) updateCardWidthFromImage(img);
      if (fullUrl && fullUrl !== thumbUrl) {
        const hiRes = new Image();
        hiRes.onload = () => {
          if (loadToken !== fullLoadToken || !activePhoto) return;
          img.src = fullUrl;
          updateCardWidthFromImage(hiRes);
        };
        hiRes.src = fullUrl;
      }
    }
    document.querySelector("#ppmModalCategory").textContent = activePhoto.category || "";
    document.querySelector("#ppmModalTitle").textContent = activePhoto.title || "";
    const dateParts = [formatDate(activePhoto.createdAt)].filter(Boolean);
    const viewCount = Number(activePhoto.views) || 0;
    const downloadCount = Number(activePhoto.downloads) || 0;
    if (viewCount > 0) dateParts.push(`${viewCount} görüntülenme`);
    if (downloadCount > 0) dateParts.push(`${downloadCount} indirme`);
    document.querySelector("#ppmModalDate").textContent = dateParts.join(" · ");

    const descEl = document.querySelector("#ppmModalDescription");
    const descText = String(activePhoto.description || "").trim();
    if (descEl) {
      descEl.textContent = descText;
      descEl.classList.toggle("hidden", !descText);
    }

    const techEl = document.querySelector("#ppmModalTech");
    if (techEl) {
      const exif = activePhoto.exif && typeof activePhoto.exif === "object" ? activePhoto.exif : null;
      const palette = Array.isArray(activePhoto.palette) ? activePhoto.palette.filter(c => /^#[0-9a-f]{3,8}$/i.test(String(c))) : [];
      const exifParts = exif
        ? [exif.camera, exif.aperture, exif.shutterSpeed, exif.iso ? `ISO ${exif.iso}` : ""].filter(Boolean)
        : [];
      if (exifParts.length || palette.length) {
        const exifHtml = exifParts.length
          ? `<span class="ppm-exif-pill">${escapeHtml(exifParts.join(" · "))}</span>`
          : "";
        const paletteHtml = palette.length
          ? `<span class="ppm-palette-list" aria-label="Baskın renk paleti">${palette.map(hex => `<i class="ppm-swatch" style="background:${escapeHtml(hex)}" title="${escapeHtml(hex)}"></i>`).join("")}</span>`
          : "";
        techEl.innerHTML = `${exifHtml}${paletteHtml}`;
        techEl.classList.remove("hidden");
      } else {
        techEl.innerHTML = "";
        techEl.classList.add("hidden");
      }
    }

    const editBtn = document.querySelector("#ppmEditPhoto");
    if (editBtn) {
      const showFullEdit = Boolean(activeOptions.canEdit);
      const showCategoryEdit = !showFullEdit && Boolean(activeOptions.canEditCategoryOnly);
      editBtn.classList.toggle("hidden", !showFullEdit && !showCategoryEdit);
      editBtn.textContent = showCategoryEdit ? "Kategori" : "Düzenle";
      editBtn.setAttribute("aria-label", showCategoryEdit ? "Kategoriyi düzenle" : "Fotoğrafı düzenle");
    }

    const ownerEl = document.querySelector("#ppmModalOwner");
    const ownerProfileUrl = activePhoto.ownerProfileUrl || (activePhoto.ownerUsername ? `/profile.html?u=${encodeURIComponent(activePhoto.ownerUsername)}` : "");
    if (activePhoto.ownerUsername || activePhoto.ownerName) {
      ownerEl.innerHTML = buildUserChip({
        avatar: activePhoto.ownerAvatar || "",
        username: activePhoto.ownerUsername || "",
        name: activePhoto.ownerName || "Sistem",
        profileUrl: ownerProfileUrl,
        isAdmin: false,
        className: "ppm-photo-author"
      });
      ownerEl.classList.remove("hidden");
    } else {
      ownerEl.innerHTML = "";
      ownerEl.classList.add("hidden");
    }

    const likeCount = typeof activePhoto.likeCount === "number"
      ? activePhoto.likeCount
      : Array.isArray(activePhoto.likes) ? activePhoto.likes.length : 0;

    document.querySelector("#ppmLikeCount").textContent = likeCount;
    document.querySelector("#ppmLikePhoto").classList.toggle("selected", Boolean(activePhoto.liked));
    const saveBtn = document.querySelector("#ppmSavePhoto");
    saveBtn.classList.toggle("selected", Boolean(activePhoto.saved));
    saveBtn.textContent = activePhoto.saved ? "Kaydedildi" : "Kaydet";

    const approvedComments = Array.isArray(activePhoto.comments)
      ? activePhoto.comments.filter(comment => !comment.status || comment.status === "approved")
      : [];
    renderComments(approvedComments);
  }

  function handleActionError(error) {
    showToast(error.message);
    if (error.status === 401 && typeof activeOptions.onAuthRequired === "function") {
      activeOptions.onAuthRequired(error);
    }
  }

  function ensureMounted() {
    if (mounted) return;
    mounted = true;

    const categoryOptionsHtml = PHOTO_CATEGORIES
      .map(cat => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`)
      .join("");

    const wrapper = document.createElement("div");
    wrapper.innerHTML = `
      <div class="ppm-modal" id="ppmImageModal" aria-hidden="true">
        <button class="modal-backdrop" type="button" data-ppm-close="ppmImageModal"></button>
        <article class="image-card" role="dialog" aria-modal="true" aria-labelledby="ppmModalTitle">
          <button class="modal-close" type="button" data-ppm-close="ppmImageModal" aria-label="Kapat">×</button>
          <img id="ppmModalImage" src="" alt="" />
          <div class="modal-info">
            <div>
              <p id="ppmModalCategory"></p>
              <h3 id="ppmModalTitle"></h3>
              <p id="ppmModalDescription" class="modal-description hidden"></p>
              <div class="modal-meta-line">
                <time id="ppmModalDate"></time>
                <span id="ppmModalOwner" class="hidden"></span>
              </div>
              <div id="ppmModalTech" class="ppm-modal-tech hidden"></div>
            </div>
            <div class="photo-actions">
              <button type="button" id="ppmEditPhoto" class="hidden" aria-label="Fotoğrafı düzenle">Düzenle</button>
              <button type="button" id="ppmLikePhoto" aria-label="Beğen">♡ <span id="ppmLikeCount">0</span></button>
              <button type="button" id="ppmSavePhoto" aria-label="Kaydet">Kaydet</button>
              <button type="button" id="ppmDownloadPhoto" aria-label="İndir">İndir</button>
              <button type="button" id="ppmReportPhoto" aria-label="Şikayet et">Şikayet</button>
            </div>
          </div>
          <div class="comments-block">
            <div id="ppmPhotoComments"></div>
            <div id="ppmReplyBanner" class="comment-reply-banner hidden">
              <span id="ppmReplyBannerText"></span>
              <button type="button" id="ppmCancelReply" aria-label="Yanıtlamayı iptal et">×</button>
            </div>
            <form id="ppmCommentForm" class="comment-form">
              <input name="text" maxlength="500" placeholder="Yorum yaz..." required />
              <button type="submit">Gönder</button>
            </form>
          </div>
        </article>
      </div>

      <div class="ppm-modal" id="ppmReportModal" aria-hidden="true">
        <button class="modal-backdrop" type="button" data-ppm-close="ppmReportModal"></button>
        <article class="report-card" role="dialog" aria-modal="true" aria-labelledby="ppmReportTitle">
          <button class="modal-close" type="button" data-ppm-close="ppmReportModal" aria-label="Kapat">×</button>
          <p class="eyebrow" id="ppmReportEyebrow">GÖRSEL ŞİKAYETİ</p>
          <h2 id="ppmReportTitle">Bu görseli neden şikayet ediyorsunuz?</h2>
          <form id="ppmReportForm">
            <div id="ppmReportOptions" class="ppm-report-options"></div>
            <button class="primary-button" type="submit">Şikayet Gönder</button>
          </form>
        </article>
      </div>

      <div class="ppm-modal" id="ppmEditModal" aria-hidden="true">
        <button class="modal-backdrop" type="button" data-ppm-close="ppmEditModal"></button>
        <article class="report-card ppm-edit-card" role="dialog" aria-modal="true" aria-labelledby="ppmEditTitle">
          <button class="modal-close" type="button" data-ppm-close="ppmEditModal" aria-label="Kapat">×</button>
          <p class="eyebrow" id="ppmEditEyebrow">FOTOĞRAF DÜZENLE</p>
          <h2 id="ppmEditTitle">Fotoğraf bilgilerini düzenle</h2>
          <form id="ppmEditForm" class="ppm-edit-form">
            <label id="ppmEditTitleField">
              <span>Başlık</span>
              <input name="title" type="text" maxlength="100" required />
            </label>
            <label>
              <span>Kategori</span>
              <select name="category" required>${categoryOptionsHtml}</select>
            </label>
            <label id="ppmEditDescField">
              <span>Açıklama</span>
              <textarea name="description" rows="4" maxlength="500" placeholder="Fotoğraf açıklaması..."></textarea>
            </label>
            <p id="ppmEditError" class="ppm-edit-error"></p>
            <div class="ppm-edit-actions">
              <button class="secondary-button" type="button" data-ppm-close="ppmEditModal">İptal</button>
              <button class="primary-button" type="submit" id="ppmEditSubmit">Kaydet</button>
            </div>
          </form>
        </article>
      </div>
    `;
    document.body.appendChild(wrapper);

    document.querySelectorAll("[data-ppm-close]").forEach(button => {
      button.addEventListener("click", () => setModalState(button.dataset.ppmClose, false));
    });

    document.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      const editModal = document.querySelector("#ppmEditModal.open");
      if (editModal) {
        setModalState("ppmEditModal", false);
        return;
      }
      const reportModal = document.querySelector("#ppmReportModal.open");
      if (reportModal) {
        setModalState("ppmReportModal", false);
        return;
      }
      const imageModal = document.querySelector("#ppmImageModal.open");
      if (imageModal) setModalState("ppmImageModal", false);
    });

    window.addEventListener("resize", () => {
      if (!activePhoto) return;
      const img = document.querySelector("#ppmModalImage");
      if (img && img.naturalWidth) updateCardWidthFromImage(img);
    });

    document.querySelector("#ppmEditPhoto").addEventListener("click", () => {
      if (!activePhoto) return;
      const categoryOnly = !activeOptions.canEdit && Boolean(activeOptions.canEditCategoryOnly);
      openEditModal(activePhoto, {
        ...activeOptions,
        categoryOnly
      });
    });

    document.querySelector("#ppmEditForm").addEventListener("submit", async event => {
      event.preventDefault();
      if (!editTargetPhoto) return;
      const form = event.currentTarget;
      const errorEl = document.querySelector("#ppmEditError");
      const submitBtn = document.querySelector("#ppmEditSubmit");
      errorEl.textContent = "";
      submitBtn.disabled = true;
      try {
        if (editCategoryOnly) {
          const category = form.elements.category.value;
          const data = await apiRequest(`/api/admin/photos/${encodeURIComponent(editTargetPhoto.id)}/category`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ category })
          });
          editTargetPhoto.category = data.category || category;
          if (activePhoto && activePhoto.id === editTargetPhoto.id) {
            activePhoto.category = editTargetPhoto.category;
            syncModalUi();
          }
          const onUpdate = editOptions.onUpdate;
          const updatedPhoto = editTargetPhoto;
          setModalState("ppmEditModal", false);
          showToast("Kategori güncellendi");
          if (typeof onUpdate === "function") onUpdate(updatedPhoto);
        } else {
          const payload = {
            title: form.elements.title.value,
            category: form.elements.category.value,
            description: form.elements.description.value
          };
          const data = await apiRequest(`/api/photos/${encodeURIComponent(editTargetPhoto.id)}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          const updated = data.photo || payload;
          editTargetPhoto.title = updated.title;
          editTargetPhoto.category = updated.category;
          editTargetPhoto.description = updated.description || "";
          if (activePhoto && activePhoto.id === editTargetPhoto.id) {
            activePhoto.title = editTargetPhoto.title;
            activePhoto.category = editTargetPhoto.category;
            activePhoto.description = editTargetPhoto.description;
            syncModalUi();
          }
          const onUpdate = editOptions.onUpdate;
          const updatedPhoto = editTargetPhoto;
          setModalState("ppmEditModal", false);
          showToast("Fotoğraf güncellendi");
          if (typeof onUpdate === "function") onUpdate(updatedPhoto);
        }
      } catch (error) {
        errorEl.textContent = error.message;
      } finally {
        submitBtn.disabled = false;
      }
    });

    document.querySelector("#ppmLikePhoto").addEventListener("click", async () => {
      if (!activePhoto) return;
      try {
        const data = await apiRequest(`/api/photos/${encodeURIComponent(activePhoto.id)}/like`, { method: "POST" });
        activePhoto.liked = data.liked;
        activePhoto.likeCount = data.likeCount;
        syncModalUi();
        if (typeof activeOptions.onUpdate === "function") activeOptions.onUpdate(activePhoto);
      } catch (error) {
        handleActionError(error);
      }
    });

    document.querySelector("#ppmSavePhoto").addEventListener("click", async () => {
      if (!activePhoto) return;
      try {
        const data = await apiRequest(`/api/photos/${encodeURIComponent(activePhoto.id)}/save`, { method: "POST" });
        activePhoto.saved = data.saved;
        syncModalUi();
        showToast(data.saved ? "Kaydedilenlere eklendi" : "Kaydetmelerden çıkarıldı");
        if (typeof activeOptions.onUpdate === "function") activeOptions.onUpdate(activePhoto);
      } catch (error) {
        handleActionError(error);
      }
    });

    document.querySelector("#ppmDownloadPhoto").addEventListener("click", async () => {
      const fullUrl = activePhoto?.imageUrl || activePhoto?.image;
      if (!fullUrl) return;
      if (activePhoto?.id) {
        apiRequest(`/api/photos/${encodeURIComponent(activePhoto.id)}/download`, { method: "POST" })
          .then(data => {
            if (activePhoto && typeof data.downloads === "number") {
              activePhoto.downloads = data.downloads;
              syncModalUi();
            }
          })
          .catch(() => {});
      }
      const baseName = (activePhoto.title || "pixel-stock").replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "pixel-stock";
      if (fullUrl.startsWith("data:")) {
        const mimeMatch = fullUrl.match(/^data:image\/([a-z0-9+]+);/i);
        const ext = mimeMatch ? (mimeMatch[1].toLowerCase() === "jpeg" ? "jpg" : mimeMatch[1].toLowerCase()) : "jpg";
        const link = document.createElement("a");
        link.href = fullUrl;
        link.download = `${baseName}.${ext}`;
        link.click();
        return;
      }
      try {
        const response = await fetch(fullUrl, { credentials: "same-origin" });
        const blob = await response.blob();
        const typeMatch = (blob.type || "").match(/^image\/([a-z0-9+.-]+)$/i);
        const ext = typeMatch ? (typeMatch[1].toLowerCase() === "jpeg" ? "jpg" : typeMatch[1].toLowerCase()) : "jpg";
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = blobUrl;
        link.download = `${baseName}.${ext}`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      } catch {
        showToast("Görsel indirilemedi.");
      }
    });

    function openReportModal(target) {
      if (!activePhoto) return;
      reportTarget = target && target.type === "comment"
        ? { type: "comment", commentId: String(target.commentId || "") }
        : { type: "photo", commentId: null };
      const isComment = reportTarget.type === "comment";
      const eyebrow = document.querySelector("#ppmReportEyebrow");
      const title = document.querySelector("#ppmReportTitle");
      const optionsWrap = document.querySelector("#ppmReportOptions");
      const reasons = isComment ? COMMENT_REPORT_REASONS : PHOTO_REPORT_REASONS;
      if (eyebrow) eyebrow.textContent = isComment ? "YORUM ŞİKAYETİ" : "GÖRSEL ŞİKAYETİ";
      if (title) title.textContent = isComment ? "Bu yorumu neden şikayet ediyorsunuz?" : "Bu görseli neden şikayet ediyorsunuz?";
      if (optionsWrap) {
        optionsWrap.innerHTML = reasons.map((reason, idx) =>
          `<label><input type="radio" name="reason" value="${escapeHtml(reason)}"${idx === 0 ? " required" : ""} /> ${escapeHtml(reason)}</label>`
        ).join("");
      }
      document.querySelector("#ppmReportForm")?.reset();
      setModalState("ppmReportModal", true);
    }

    document.querySelector("#ppmReportPhoto").addEventListener("click", () => {
      openReportModal({ type: "photo", commentId: null });
    });

    document.querySelector("#ppmPhotoComments").addEventListener("click", event => {
      const replyBtn = event.target.closest("[data-reply-comment]");
      if (replyBtn && activePhoto) {
        setReplyTarget({
          id: replyBtn.dataset.replyComment,
          authorLabel: replyBtn.dataset.replyAuthor
        });
        return;
      }
      const btn = event.target.closest("[data-report-comment]");
      if (!btn || !activePhoto) return;
      openReportModal({ type: "comment", commentId: btn.dataset.reportComment });
    });

    document.querySelector("#ppmCancelReply").addEventListener("click", () => {
      clearReplyTarget();
    });

    document.querySelector("#ppmReportForm").addEventListener("submit", async event => {
      event.preventDefault();
      if (!activePhoto) return;
      const form = event.currentTarget;
      const reason = new FormData(form).get("reason");
      const isComment = reportTarget.type === "comment" && reportTarget.commentId;
      const endpoint = isComment
        ? `/api/photos/${encodeURIComponent(activePhoto.id)}/comments/${encodeURIComponent(reportTarget.commentId)}/report`
        : `/api/photos/${encodeURIComponent(activePhoto.id)}/report`;
      try {
        await apiRequest(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason })
        });
        form.reset();
        setModalState("ppmReportModal", false);
        showToast(isComment ? "Yorum şikayeti alındı" : "Şikayet alındı");
        if (typeof activeOptions.onUpdate === "function") activeOptions.onUpdate(activePhoto);
      } catch (error) {
        setModalState("ppmReportModal", false);
        handleActionError(error);
      }
    });

    document.querySelector("#ppmCommentForm").addEventListener("submit", async event => {
      event.preventDefault();
      if (!activePhoto) return;
      const form = event.currentTarget;
      const activeReply = replyTarget;
      const payload = { text: form.text.value };
      if (activeReply?.id) payload.parentId = activeReply.id;
      try {
        const data = await apiRequest(`/api/photos/${encodeURIComponent(activePhoto.id)}/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (data.pending) {
          showToast(activeReply ? "Yanıtınız admin onayına gönderildi" : "Yorumunuz admin onayına gönderildi");
        } else {
          activePhoto.comments = data.comments || [];
          renderComments(activePhoto.comments);
          if (typeof activeOptions.onUpdate === "function") activeOptions.onUpdate(activePhoto);
        }
        form.reset();
        clearReplyTarget();
      } catch (error) {
        handleActionError(error);
      }
    });
  }

  function openEditModal(photo, options = {}) {
    if (!photo) return;
    ensureMounted();
    editTargetPhoto = photo;
    editOptions = options;
    editCategoryOnly = Boolean(options.categoryOnly);
    const form = document.querySelector("#ppmEditForm");
    const titleField = document.querySelector("#ppmEditTitleField");
    const descField = document.querySelector("#ppmEditDescField");
    const eyebrow = document.querySelector("#ppmEditEyebrow");
    const heading = document.querySelector("#ppmEditTitle");
    const errorEl = document.querySelector("#ppmEditError");
    errorEl.textContent = "";

    titleField.classList.toggle("hidden", editCategoryOnly);
    descField.classList.toggle("hidden", editCategoryOnly);
    form.elements.title.required = !editCategoryOnly;
    form.elements.title.value = photo.title || "";
    form.elements.description.value = photo.description || "";
    const currentCat = PHOTO_CATEGORIES.includes(photo.category) ? photo.category : PHOTO_CATEGORIES[0];
    form.elements.category.value = currentCat;
    eyebrow.textContent = editCategoryOnly ? "KATEGORİ DÜZENLE" : "FOTOĞRAF DÜZENLE";
    heading.textContent = editCategoryOnly ? "Fotoğraf kategorisini değiştir" : "Fotoğraf bilgilerini düzenle";
    setModalState("ppmEditModal", true);
  }

  window.PixelPhotoModal = {
    CATEGORIES: [...PHOTO_CATEGORIES],
    open(photo, options = {}) {
      if (!photo) return;
      ensureMounted();
      clearReplyTarget();
      activePhoto = photo;
      activeOptions = options;
      syncModalUi();
      setModalState("ppmImageModal", true);
      if (photo.id && photo.status === "approved") {
        apiRequest(`/api/photos/${encodeURIComponent(photo.id)}/view`, { method: "POST" })
          .then(data => {
            if (activePhoto && activePhoto.id === photo.id && typeof data.views === "number") {
              activePhoto.views = data.views;
              syncModalUi();
            }
          })
          .catch(() => {});
      }
    },
    openEdit(photo, options = {}) {
      if (typeof options.showToast === "function") {
        activeOptions = { ...activeOptions, showToast: options.showToast };
      }
      openEditModal(photo, options);
    },
    close() {
      setModalState("ppmEditModal", false);
      setModalState("ppmReportModal", false);
      setModalState("ppmImageModal", false);
    }
  };
})();
