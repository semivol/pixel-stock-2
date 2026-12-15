(() => {
  let overview = { stats: {}, users: [], photos: [] };
  let targetMode = "all";
  let activeLogFilter = "all";
  let allLogs = [];
  let isBusy = false;

  const toastEl = document.querySelector("#toast");
  const simErrorEl = document.querySelector("#simError");
  const userGenErrorEl = document.querySelector("#userGenError");
  const photoGenErrorEl = document.querySelector("#photoGenError");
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
  const generateUsersBtn = document.querySelector("#generateUsersBtn");
  const generatePhotosBtn = document.querySelector("#generatePhotosBtn");
  const quickStartBtn = document.querySelector("#quickStartBtn");
  const quickStartProgress = document.querySelector("#quickStartProgress");

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toastEl.classList.remove("show"), 2600);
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

  function setBusy(busy, activeButton = null, activeLabel = "") {
    isBusy = busy;
    [startBtn, generateUsersBtn, generatePhotosBtn, quickStartBtn].forEach(btn => {
      if (!btn) return;
      btn.disabled = busy;
    });
    if (busy && activeButton && activeLabel) {
      activeButton.dataset.prevLabel = activeButton.querySelector(".cta-text")?.textContent || "";
      const textEl = activeButton.querySelector(".cta-text");
      if (textEl) textEl.textContent = activeLabel;
    } else if (!busy) {
      [startBtn, generateUsersBtn, generatePhotosBtn, quickStartBtn].forEach(btn => {
        if (btn && btn.dataset.prevLabel) {
          const textEl = btn.querySelector(".cta-text");
          if (textEl) textEl.textContent = btn.dataset.prevLabel;
          delete btn.dataset.prevLabel;
        }
      });
    }
  }

  function applyOverview(data) {
    if (!data) return;
    overview = {
      stats: data.stats || overview.stats,
      users: data.users || overview.users,
      photos: data.photos || overview.photos
    };
    renderStats();
    renderTargetSelectors();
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

  function setActiveModule(moduleName) {
    document.querySelectorAll(".module-tab").forEach(tab => {
      const active = tab.dataset.module === moduleName;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("[data-module-pane]").forEach(pane => {
      pane.classList.toggle("hidden", pane.dataset.modulePane !== moduleName);
    });
  }

  const LOG_TYPE_LABELS = {
    user: "KULLANICI",
    photo: "FOTOĞRAF",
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
          <p>${allLogs.length ? "Bu filtrede kayıt bulunmuyor." : "Henüz işlem başlatılmadı."}</p>
          <small>${allLogs.length ? "Başka bir filtre sekmesi seçebilirsiniz." : "Yukarıdaki <strong>Hızlı Başlangıç</strong> butonunu veya soldaki modülleri kullanarak simülasyonu başlatabilirsiniz."}</small>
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
    if (entries.length > 60) {
      const frag = document.createDocumentFragment();
      entries.forEach(entry => {
        allLogs.unshift(entry);
      });
      if (allLogs.length > 500) allLogs = allLogs.slice(0, 500);
      logCountEl.textContent = allLogs.length;
      const empty = logStreamEl.querySelector(".log-empty");
      if (empty) empty.remove();
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (activeLogFilter === "all" || activeLogFilter === entry.type) {
          frag.appendChild(createLogElement(entry));
        }
      }
      logStreamEl.prepend(frag);
      while (logStreamEl.children.length > 500) {
        logStreamEl.lastElementChild?.remove();
      }
      return;
    }
    const delayMs = entries.length > 35 ? 18 : 45;
    for (const entry of entries) {
      allLogs.unshift(entry);
      if (allLogs.length > 500) allLogs.pop();
      logCountEl.textContent = allLogs.length;
      if (activeLogFilter === "all" || activeLogFilter === entry.type) {
        const empty = logStreamEl.querySelector(".log-empty");
        if (empty) empty.remove();
        logStreamEl.prepend(createLogElement(entry));
        while (logStreamEl.children.length > 500) {
          logStreamEl.lastElementChild?.remove();
        }
      }
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  function pushSingleLog(type, message) {
    const entry = { type, message, timestamp: Date.now() };
    allLogs.unshift(entry);
    logCountEl.textContent = allLogs.length;
    if (activeLogFilter === "all" || activeLogFilter === entry.type) {
      const empty = logStreamEl.querySelector(".log-empty");
      if (empty) empty.remove();
      logStreamEl.prepend(createLogElement(entry));
    }
  }

  async function loadOverview(silent = false) {
    try {
      const data = await api("/api/bot/overview");
      applyOverview(data);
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

  document.querySelectorAll(".module-tab").forEach(tab => {
    tab.addEventListener("click", () => setActiveModule(tab.dataset.module));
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

  // 1. Etkileşim Simülasyonu
  document.querySelector("#simulationForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (isBusy) return;
    simErrorEl.textContent = "";

    const payload = {
      targetMode,
      targetPhotoId: photoSelect.value,
      targetUserId: userSelect.value,
      likes: Math.max(0, Math.floor(Number(document.querySelector("#likesInput").value) || 0)),
      comments: Math.max(0, Math.floor(Number(document.querySelector("#commentsInput").value) || 0)),
      follows: Math.max(0, Math.floor(Number(document.querySelector("#followsInput").value) || 0)),
      views: Math.max(0, Math.floor(Number(document.querySelector("#viewsInput").value) || 0)),
      downloads: Math.max(0, Math.floor(Number(document.querySelector("#downloadsInput").value) || 0))
    };

    setBusy(true, startBtn, "Etkileşimler İşleniyor...");
    try {
      const data = await api("/api/bot/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      applyOverview(data);
      const s = data.summary || {};
      runSummaryEl.textContent = `Etkileşim özeti: +${s.likes || 0} beğeni · +${s.comments || 0} yorum · +${s.follows || 0} takip · +${s.views || 0} görüntülenme · +${s.downloads || 0} indirme kaydedildi.`;
      runSummaryEl.classList.remove("hidden");
      await appendLogsAnimated(data.logs || []);
      showToast("Etkileşim simülasyonu tamamlandı");
    } catch (error) {
      if (error.status === 401) return window.location.replace("/");
      simErrorEl.textContent = error.message;
    } finally {
      setBusy(false);
    }
  });

  // 2. Otomatik Kullanıcı Oluşturucu
  document.querySelector("#generateUsersForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (isBusy) return;
    userGenErrorEl.textContent = "";
    const count = Math.max(1, Math.floor(Number(document.querySelector("#userCountInput").value) || 1));

    setBusy(true, generateUsersBtn, `${count} Fotoğrafçı Oluşturuluyor...`);
    try {
      const data = await api("/api/bot/generate-users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count })
      });
      applyOverview(data);
      runSummaryEl.textContent = `${data.createdCount || count} yeni fotoğrafçı profili (avatar + banner + biyografi) onaylı olarak eklendi.`;
      runSummaryEl.classList.remove("hidden");
      await appendLogsAnimated(data.logs || []);
      showToast(`${data.createdCount || count} fotoğrafçı oluşturuldu`);
    } catch (error) {
      if (error.status === 401) return window.location.replace("/");
      userGenErrorEl.textContent = error.message;
    } finally {
      setBusy(false);
    }
  });

  // 3. Otomatik Stok Fotoğraf Çekici
  document.querySelector("#generatePhotosForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (isBusy) return;
    photoGenErrorEl.textContent = "";
    const count = Math.max(1, Math.floor(Number(document.querySelector("#photoCountInput").value) || 1));
    const category = document.querySelector("#stockCategorySelect").value || "Tümü";

    setBusy(true, generatePhotosBtn, `${count} Stok Fotoğraf İndiriliyor...`);
    try {
      const data = await api("/api/bot/generate-photos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count, category })
      });
      applyOverview(data);
      runSummaryEl.textContent = `${data.createdCount || count} yeni stok fotoğraf (${category}) EXIF ve renk paletiyle yayına alındı.`;
      runSummaryEl.classList.remove("hidden");
      await appendLogsAnimated(data.logs || []);
      showToast(`${data.createdCount || count} fotoğraf yayınlandı`);
    } catch (error) {
      if (error.status === 401) return window.location.replace("/");
      photoGenErrorEl.textContent = error.message;
    } finally {
      setBusy(false);
    }
  });

  // 4. Tek Tıkla "Siteyi Canlandır (Tam Simülasyon)"
  function setQuickStartStep(stepNum, state) {
    const el = quickStartProgress.querySelector(`[data-qs-step="${stepNum}"]`);
    if (!el) return;
    el.classList.remove("active", "done");
    if (state) el.classList.add(state);
  }

  quickStartBtn.addEventListener("click", async () => {
    if (isBusy) return;
    simErrorEl.textContent = "";
    userGenErrorEl.textContent = "";
    photoGenErrorEl.textContent = "";

    quickStartProgress.classList.remove("hidden");
    setQuickStartStep(1, "active");
    setQuickStartStep(2, "");
    setQuickStartStep(3, "");

    setBusy(true, quickStartBtn, "1/3 — 5 Fotoğrafçı Oluşturuluyor...");
    pushSingleLog("info", "Hızlı Başlangıç başlatıldı: 5 Kullanıcı + 15 Fotoğraf + 40 Etkileşim üretiliyor...");

    try {
      // Adım 1: 5 Kullanıcı
      const userData = await api("/api/bot/generate-users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count: 5 })
      });
      applyOverview(userData);
      setQuickStartStep(1, "done");
      await appendLogsAnimated(userData.logs || []);

      // Adım 2: 15 Fotoğraf
      setQuickStartStep(2, "active");
      quickStartBtn.querySelector(".cta-text").textContent = "2/3 — 15 Stok Fotoğraf İndiriliyor...";
      const photoData = await api("/api/bot/generate-photos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count: 15, category: "Tümü" })
      });
      applyOverview(photoData);
      setQuickStartStep(2, "done");
      await appendLogsAnimated(photoData.logs || []);

      // Adım 3: 40 Etkileşim (12 beğeni + 8 yorum + 6 takip + 10 görüntülenme + 4 indirme = 40)
      setQuickStartStep(3, "active");
      quickStartBtn.querySelector(".cta-text").textContent = "3/3 — 40 Etkileşim Dağıtılıyor...";
      const simData = await api("/api/bot/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetMode: "all",
          likes: 12,
          comments: 8,
          follows: 6,
          views: 10,
          downloads: 4
        })
      });
      applyOverview(simData);
      setQuickStartStep(3, "done");
      await appendLogsAnimated(simData.logs || []);

      const s = simData.summary || {};
      const totalInteractions = (s.likes || 0) + (s.comments || 0) + (s.follows || 0) + (s.views || 0) + (s.downloads || 0);
      runSummaryEl.textContent = `Tam Simülasyon tamamlandı: +${userData.createdCount || 5} kullanıcı · +${photoData.createdCount || 15} fotoğraf · +${totalInteractions} etkileşim Keşfet galerisinde yayında!`;
      runSummaryEl.classList.remove("hidden");
      pushSingleLog("info", `Tam Simülasyon bitti! +${userData.createdCount || 5} kullanıcı, +${photoData.createdCount || 15} fotoğraf, +${totalInteractions} etkileşim veritabanına işlendi.`);
      showToast("Tam Simülasyon başarıyla tamamlandı!");
    } catch (error) {
      if (error.status === 401) return window.location.replace("/");
      pushSingleLog("info", `Hata: ${error.message}`);
      showToast(error.message);
    } finally {
      setBusy(false);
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
