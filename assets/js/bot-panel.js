(() => {
  let overview = { stats: {}, users: [], photos: [] };
  let targetMode = "all";
  let activeLogFilter = "all";
  let allLogs = [];
  let isRunning = false;

  const toastEl = document.querySelector("#toast");
  const simErrorEl = document.querySelector("#simError");
  const logStreamEl = document.querySelector("#logStream");
  const logCountEl = document.querySelector("#logCount");
  const runSummaryEl = document.querySelector("#runSummary");
  const photoSelect = document.querySelector("#targetPhotoSelect");
  const userSelect = document.querySelector("#targetUserSelect");
  const photoPickerWrap = document.querySelector("#photoPickerWrap");
  const userPickerWrap = document.querySelector("#userPickerWrap");
  const photoPreviewCard = document.querySelector("#photoPreviewCard");
  const userPreviewCard = document.querySelector("#userPreviewCard");
  const startBtn = document.querySelector("#startSimulationBtn");

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toastEl.classList.remove("show"), 2400);
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    }[char]));
  }

  function formatTime(ts) {
    const d = new Date(ts || Date.now());
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  }

  async function api(url, options = {}) {
    const response = await fetch(url, { credentials: "same-origin", ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(data.error || "İşlem gerçekleştirilemedi.");
      err.status = response.status;
      throw err;
    }
    return data;
  }

  function renderStats() {
    const s = overview.stats || {};
    document.querySelector("#statPhotos").textContent = s.approvedPhotos ?? 0;
    document.querySelector("#statUsers").textContent = s.approvedUsers ?? 0;
    document.querySelector("#statLikes").textContent = s.totalLikes ?? 0;
    document.querySelector("#statComments").textContent = s.totalComments ?? 0;
    document.querySelector("#statViews").textContent = s.totalViews ?? 0;
    document.querySelector("#statDownloads").textContent = s.totalDownloads ?? 0;
  }

  function renderTargetSelectors() {
    const prevPhoto = photoSelect.value;
    const prevUser = userSelect.value;

    const photos = overview.photos || [];
    photoSelect.innerHTML = photos.length
      ? photos.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)} • ${escapeHtml(p.category)} (${p.ownerUsername ? `@${escapeHtml(p.ownerUsername)}` : "Pixel Stock"})</option>`).join("")
      : `<option value="">Onaylı fotoğraf bulunamadı</option>`;
    if (prevPhoto && photos.some(p => p.id === prevPhoto)) {
      photoSelect.value = prevPhoto;
    }

    const users = overview.users || [];
    userSelect.innerHTML = users.length
      ? users.map(u => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)} (@${escapeHtml(u.username)}) • ${u.photoCount} fotoğraf</option>`).join("")
      : `<option value="">Onaylı kullanıcı bulunamadı</option>`;
    if (prevUser && users.some(u => u.id === prevUser)) {
      userSelect.value = prevUser;
    }

    renderTargetPreviews();
  }

  function renderTargetPreviews() {
    const selectedPhoto = (overview.photos || []).find(p => p.id === photoSelect.value);
    if (selectedPhoto) {
      photoPreviewCard.innerHTML = `
        <img src="${escapeHtml(selectedPhoto.thumbUrl)}" alt="" />
        <div class="target-preview-meta">
          <strong>${escapeHtml(selectedPhoto.title)}</strong>
          <small>${escapeHtml(selectedPhoto.category)} · ${selectedPhoto.likeCount} beğeni · ${selectedPhoto.commentCount} yorum · ${selectedPhoto.views} görüntülenme · ${selectedPhoto.downloads} indirme</small>
        </div>`;
      photoPreviewCard.classList.remove("hidden");
    } else {
      photoPreviewCard.classList.add("hidden");
    }

    const selectedUser = (overview.users || []).find(u => u.id === userSelect.value);
    if (selectedUser) {
      const initial = escapeHtml(String(selectedUser.name || selectedUser.username || "?").trim().charAt(0).toUpperCase());
      userPreviewCard.innerHTML = `
        <div class="target-preview-avatar">${selectedUser.avatar ? `<img src="${escapeHtml(selectedUser.avatar)}" alt="" />` : initial}</div>
        <div class="target-preview-meta">
          <strong>${escapeHtml(selectedUser.name)} (@${escapeHtml(selectedUser.username)})</strong>
          <small>${selectedUser.photoCount} fotoğraf · ${selectedUser.followerCount} takipçi · ${selectedUser.followingCount} takip</small>
        </div>`;
      userPreviewCard.classList.remove("hidden");
    } else {
      userPreviewCard.classList.add("hidden");
    }
  }

  function setTargetMode(mode) {
    targetMode = mode;
    document.querySelectorAll(".mode-tab").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    photoPickerWrap.classList.toggle("hidden", mode !== "photo");
    userPickerWrap.classList.toggle("hidden", mode !== "user");
  }

  const LOG_TYPE_LABELS = {
    like: "BEĞENİ",
    comment: "YORUM",
    follow: "TAKİP",
    view: "GÖRÜNTÜLENME",
    download: "İNDİRME",
    info: "BİLGİ"
  };

  function createLogElement(entry) {
    const el = document.createElement("div");
    el.className = "log-item";
    el.dataset.type = entry.type || "info";
    const label = LOG_TYPE_LABELS[entry.type] || "İŞLEM";
    el.innerHTML = `
      <span class="log-badge ${escapeHtml(entry.type || "info")}">${label}</span>
      <div class="log-body">${escapeHtml(entry.message)}</div>
      <span class="log-time">${formatTime(entry.timestamp)}</span>`;
    return el;
  }

  function renderLogs() {
    const filtered = activeLogFilter === "all"
      ? allLogs
      : allLogs.filter(item => item.type === activeLogFilter);
    logCountEl.textContent = allLogs.length;
    if (!filtered.length) {
      logStreamEl.innerHTML = `
        <div class="log-empty">
          <p>${allLogs.length ? "Bu filtrede kayıt bulunmuyor." : "Henüz simülasyon başlatılmadı."}</p>
          <small>${allLogs.length ? "Başka bir filtre sekmesi seçebilirsiniz." : "Soldaki panelden hedef ve etkileşim miktarlarını seçip <strong>Etkileşimi Başlat</strong> butonuna tıklayın."}</small>
        </div>`;
      return;
    }
    logStreamEl.innerHTML = "";
    filtered.forEach(entry => {
      logStreamEl.appendChild(createLogElement(entry));
    });
  }

  async function appendLogsAnimated(entries) {
    if (!Array.isArray(entries) || !entries.length) return;
    const delayMs = entries.length > 40 ? 25 : 65;
    for (const entry of entries) {
      allLogs.unshift(entry);
      logCountEl.textContent = allLogs.length;
      if (activeLogFilter === "all" || activeLogFilter === entry.type) {
        const empty = logStreamEl.querySelector(".log-empty");
        if (empty) empty.remove();
        logStreamEl.prepend(createLogElement(entry));
      }
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  async function loadOverview(silent = false) {
    try {
      const data = await api("/api/bot/overview");
      overview = data;
      renderStats();
      renderTargetSelectors();
      if (!silent) showToast("Veriler güncellendi");
    } catch (error) {
      if (error.status === 401) {
        window.location.replace("/");
        return;
      }
      showToast(error.message);
    }
  }

  function setMetricValues({ likes, comments, follows, views, downloads }) {
    const pairs = [
      ["likesInput", "likesRange", likes],
      ["commentsInput", "commentsRange", comments],
      ["followsInput", "followsRange", follows],
      ["viewsInput", "viewsRange", views],
      ["downloadsInput", "downloadsRange", downloads]
    ];
    pairs.forEach(([numId, rangeId, val]) => {
      const numEl = document.querySelector(`#${numId}`);
      const rangeEl = document.querySelector(`#${rangeId}`);
      if (numEl) numEl.value = val;
      if (rangeEl) rangeEl.value = Math.min(Number(rangeEl.max), val);
    });
  }

  document.querySelectorAll("[data-sync]").forEach(input => {
    input.addEventListener("input", () => {
      const target = document.querySelector(`#${input.dataset.sync}`);
      if (!target) return;
      if (target.type === "range") {
        target.value = Math.min(Number(target.max), Math.max(Number(target.min), Number(input.value) || 0));
      } else {
        target.value = input.value;
      }
    });
  });

  document.querySelectorAll(".mode-tab").forEach(btn => {
    btn.addEventListener("click", () => setTargetMode(btn.dataset.mode));
  });

  photoSelect.addEventListener("change", renderTargetPreviews);
  userSelect.addEventListener("change", renderTargetPreviews);

  const PRESETS = {
    light: { likes: 3, comments: 2, follows: 1, views: 15, downloads: 4 },
    medium: { likes: 12, comments: 6, follows: 4, views: 60, downloads: 18 },
    boost: { likes: 35, comments: 15, follows: 10, views: 200, downloads: 55 },
    reset: { likes: 0, comments: 0, follows: 0, views: 0, downloads: 0 }
  };

  document.querySelectorAll("[data-preset]").forEach(btn => {
    btn.addEventListener("click", () => {
      const preset = PRESETS[btn.dataset.preset];
      if (preset) setMetricValues(preset);
    });
  });

  document.querySelector("#logFilters").addEventListener("click", event => {
    const chip = event.target.closest("[data-log-filter]");
    if (!chip) return;
    activeLogFilter = chip.dataset.logFilter;
    document.querySelectorAll(".filter-chip").forEach(c => c.classList.toggle("active", c === chip));
    renderLogs();
  });

  document.querySelector("#clearLogsBtn").addEventListener("click", () => {
    allLogs = [];
    runSummaryEl.classList.add("hidden");
    renderLogs();
  });

  document.querySelector("#refreshOverviewBtn").addEventListener("click", () => {
    void loadOverview(false);
  });

  document.querySelector("#botLogoutBtn").addEventListener("click", async () => {
    try {
      await api("/api/bot/logout", { method: "POST" });
    } catch {}
    window.location.replace("/");
  });

  document.querySelector("#simulationForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (isRunning) return;
    simErrorEl.textContent = "";

    const payload = {
      targetMode,
      targetPhotoId: photoSelect.value,
      targetUserId: userSelect.value,
      likes: Number(document.querySelector("#likesInput").value) || 0,
      comments: Number(document.querySelector("#commentsInput").value) || 0,
      follows: Number(document.querySelector("#followsInput").value) || 0,
      views: Number(document.querySelector("#viewsInput").value) || 0,
      downloads: Number(document.querySelector("#downloadsInput").value) || 0
    };

    isRunning = true;
    startBtn.disabled = true;
    startBtn.querySelector(".cta-text").textContent = "Etkileşimler İşleniyor...";

    try {
      const data = await api("/api/bot/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      overview = {
        stats: data.stats || overview.stats,
        users: data.users || overview.users,
        photos: data.photos || overview.photos
      };
      renderStats();
      renderTargetSelectors();

      const s = data.summary || {};
      runSummaryEl.textContent = `Son işlem özeti: +${s.likes || 0} beğeni · +${s.comments || 0} yorum · +${s.follows || 0} takip · +${s.views || 0} görüntülenme · +${s.downloads || 0} indirme veritabanına kaydedildi.`;
      runSummaryEl.classList.remove("hidden");

      await appendLogsAnimated(data.logs || []);
      showToast("Simülasyon tamamlandı");
    } catch (error) {
      if (error.status === 401) {
        window.location.replace("/");
        return;
      }
      simErrorEl.textContent = error.message;
    } finally {
      isRunning = false;
      startBtn.disabled = false;
      startBtn.querySelector(".cta-text").textContent = "Etkileşimi Başlat";
    }
  });

  async function init() {
    try {
      const session = await api("/api/bot/session");
      if (!session.bot) {
        window.location.replace("/");
        return;
      }
      await loadOverview(true);
    } catch {
      window.location.replace("/");
    }
  }

  init();
})();
