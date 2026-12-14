let conversations = [];
let searchUsers = [];
let activePeer = null;
let currentUser = null;
let searchQuery = "";
let searchTimer = null;
let searchToken = 0;

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "İşlem gerçekleştirilemedi.");
  return data;
}

function toast(message) {
  const el = document.querySelector("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 1800);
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

function isAdminPeer(peer) {
  return Boolean(peer && (peer.isAdmin || peer.id === "admin"));
}

function formatPeerLabel(peer) {
  if (!peer) return "";
  return isAdminPeer(peer) ? "Pixel Stock" : `@${peer.username}`;
}

function sortConversations() {
  conversations.sort((a, b) => {
    const aAdmin = isAdminPeer(a.peer);
    const bAdmin = isAdminPeer(b.peer);
    if (aAdmin !== bAdmin) return aAdmin ? -1 : 1;
    return (b.messages.at(-1)?.createdAt || 0) - (a.messages.at(-1)?.createdAt || 0);
  });
}

async function init() {
  try {
    const session = await api("/api/session");
    if (!session.user) {
      window.location.replace("/");
      return;
    }
    currentUser = session.user;
    const data = await api("/api/messages/conversations");
    conversations = data.conversations || [];
    sortConversations();
    const initialPeerId = new URLSearchParams(window.location.search).get("peer");
    if (initialPeerId) {
      const targetConv = conversations.find(item => item.peer.id === initialPeerId);
      if (targetConv) {
        activePeer = targetConv.peer;
        renderConversations();
        renderChat();
        void markConversationRead(activePeer.id);
        return;
      }
    }
    renderConversations();
  } catch (error) {
    toast(error.message);
  }
}

function renderPeerItem(peer, options = {}) {
  const admin = isAdminPeer(peer);
  const avatarSrc = admin ? "/assets/favicon.svg" : peer.avatar;
  const avatarHtml = avatarSrc
    ? `<img src="${escapeHtml(avatarSrc)}" alt="" loading="lazy" decoding="async">`
    : escapeHtml(String(peer.name || peer.username || "?").charAt(0).toUpperCase());
  const unreadHtml = options.unreadCount > 0
    ? `<span class="unread-badge">${options.unreadCount}</span>`
    : "";
  const primaryText = options.lastText ?? (peer.name || "Sohbet başlat");
  const secondaryText = !admin && peer.name && options.lastText !== undefined ? peer.name : "";
  const attr = options.isSearchResult
    ? `data-search-user-id="${escapeHtml(peer.id)}"`
    : `data-peer-id="${escapeHtml(peer.id)}"`;
  return `
    <button class="conversation ${activePeer?.id === peer.id ? "active" : ""} ${admin ? "is-admin" : ""}" type="button" ${attr}>
      <div class="conversation-avatar ${admin ? "is-admin-avatar" : ""}">${avatarHtml}</div>
      <div class="conversation-copy">
        <div class="conversation-top">
          <strong>${escapeHtml(formatPeerLabel(peer))}</strong>
          ${unreadHtml}
        </div>
        <span>${escapeHtml(primaryText)}</span>
        ${secondaryText ? `<small>${escapeHtml(secondaryText)}</small>` : ""}
      </div>
    </button>
  `;
}

function renderConversations() {
  const term = searchQuery.trim().replace(/^@/, "").toLocaleLowerCase("tr");
  const filtered = conversations.filter(conversation => {
    if (!term) return true;
    const peer = conversation.peer;
    return `${peer.name || ""} ${peer.username || ""}`.toLocaleLowerCase("tr").includes(term);
  });

  const existingIds = new Set(conversations.map(item => item.peer.id));
  const extraUsers = term ? searchUsers.filter(user => !existingIds.has(user.id)) : [];

  const container = document.querySelector("#conversations");
  if (!filtered.length && !extraUsers.length) {
    container.innerHTML = `<p class="chat-empty">${term ? "Eşleşen sohbet veya kullanıcı bulunamadı" : "Konuşma yok"}</p>`;
    return;
  }

  let html = filtered.map((conversation, index) => {
    const admin = isAdminPeer(conversation.peer);
    const nextIsAdmin = isAdminPeer(filtered[index + 1]?.peer);
    const showDivider = admin && !nextIsAdmin;
    const itemHtml = renderPeerItem(conversation.peer, {
      unreadCount: conversation.unreadCount || 0,
      lastText: conversation.messages.at(-1)?.text || "Mesaj yok"
    });
    return `${itemHtml}${showDivider ? `<div class="conversation-divider" role="separator"></div>` : ""}`;
  }).join("");

  if (extraUsers.length) {
    html += `<div class="search-section-label">Kullanıcılar</div>`;
    html += extraUsers.map(user => renderPeerItem(user, { isSearchResult: true })).join("");
  }

  container.innerHTML = html;
}

async function markConversationRead(peerId) {
  const target = conversations.find(item => item.peer.id === peerId);
  if (!target || !target.unreadCount) return;
  target.unreadCount = 0;
  renderConversations();
  try {
    await api("/api/messages/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ peerId })
    });
  } catch {}
}

document.querySelector("#conversations").addEventListener("click", event => {
  const searchButton = event.target.closest("[data-search-user-id]");
  if (searchButton) {
    const found = searchUsers.find(user => user.id === searchButton.dataset.searchUserId);
    if (!found) return;
    activePeer = found;
    if (!conversations.some(item => item.peer.id === found.id)) {
      conversations.push({ peer: found, messages: [], unreadCount: 0 });
      sortConversations();
    }
    renderConversations();
    renderChat();
    return;
  }

  const button = event.target.closest("[data-peer-id]");
  if (!button) return;
  const conversation = conversations.find(item => item.peer.id === button.dataset.peerId);
  if (!conversation) return;
  activePeer = conversation.peer;
  renderConversations();
  renderChat();
  void markConversationRead(activePeer.id);
});

document.querySelector("#conversationSearch").addEventListener("input", event => {
  searchQuery = event.currentTarget.value;
  renderConversations();
  clearTimeout(searchTimer);
  const cleaned = searchQuery.trim().replace(/^@/, "");
  if (!cleaned) {
    searchUsers = [];
    renderConversations();
    return;
  }
  const token = ++searchToken;
  searchTimer = setTimeout(async () => {
    try {
      const data = await api(`/api/users/search?q=${encodeURIComponent(cleaned)}`);
      if (token !== searchToken) return;
      searchUsers = data.users || [];
      renderConversations();
    } catch {}
  }, 150);
});

function renderChat() {
  const header = document.querySelector("#chatHeader");
  const chatBody = document.querySelector("#chatBody");
  if (!activePeer) {
    header.innerHTML = `<p>Bir kullanıcı seçin</p>`;
    chatBody.innerHTML = `<p class="chat-empty">Mesajlaşmaya başla</p>`;
    return;
  }
  const admin = isAdminPeer(activePeer);
  const avatarSrc = admin ? "/assets/favicon.svg" : activePeer.avatar;
  const avatarHtml = avatarSrc
    ? `<img src="${escapeHtml(avatarSrc)}" alt="">`
    : escapeHtml(String(activePeer.name || activePeer.username || "?").charAt(0).toUpperCase());

  header.innerHTML = `
    <div class="chat-peer-head">
      <div class="conversation-avatar ${admin ? "is-admin-avatar" : ""}">${avatarHtml}</div>
      <h2>${escapeHtml(formatPeerLabel(activePeer))}</h2>
    </div>
    <button class="chat-delete-btn" type="button" id="deleteConversationButton">Sohbeti Sil</button>
  `;

  const conversation = conversations.find(item => item.peer.id === activePeer.id);
  const messages = conversation?.messages || [];
  chatBody.innerHTML = messages.length
    ? messages.map(message => {
        const actionHtml = message.action?.url && message.action?.label
          ? `<div class="bubble-actions"><a class="message-action-btn" href="${escapeHtml(message.action.url)}">${escapeHtml(message.action.label)}</a></div>`
          : "";
        return `<div class="bubble-row ${message.fromId === currentUser.id ? "mine" : ""}"><div class="bubble"><p>${escapeHtml(message.text)}</p>${actionHtml}</div></div>`;
      }).join("")
    : `<p class="chat-empty">İlk mesajı gönder</p>`;
  chatBody.scrollTop = chatBody.scrollHeight;
}

async function deleteActiveConversation() {
  if (!activePeer) return;
  const label = formatPeerLabel(activePeer);
  if (!window.confirm(`${label} ile olan sohbeti silmek istediğinize emin misiniz?`)) return;
  const peerId = activePeer.id;
  try {
    await api(`/api/messages/conversations/${encodeURIComponent(peerId)}`, {
      method: "DELETE"
    });
    conversations = conversations.filter(item => item.peer.id !== peerId);
    activePeer = null;
    renderConversations();
    renderChat();
    toast("Sohbet silindi.");
  } catch (error) {
    toast(error.message);
  }
}

document.querySelector("#chatHeader").addEventListener("click", event => {
  if (event.target.closest("#deleteConversationButton")) {
    void deleteActiveConversation();
  }
});

document.querySelector("#sendForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!activePeer) {
    toast("Önce bir sohbet seçin");
    return;
  }
  try {
    await api("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        peerId: activePeer.id,
        username: activePeer.username,
        text: form.text.value
      })
    });
    form.reset();
    await refresh();
  } catch (error) {
    toast(error.message);
  }
});

async function refresh() {
  const data = await api("/api/messages/conversations");
  conversations = data.conversations || [];
  sortConversations();
  if (activePeer) {
    const exists = conversations.find(item => item.peer.id === activePeer.id);
    if (exists) activePeer = exists.peer;
  }
  renderConversations();
  renderChat();
}

document.querySelector("#newMessageButton").addEventListener("click", () => {
  document.querySelector("#newModal").classList.add("open");
});

document.querySelectorAll("[data-close]").forEach(button => {
  button.addEventListener("click", () => document.querySelector(`#${button.dataset.close}`).classList.remove("open"));
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") document.querySelector("#newModal").classList.remove("open");
});

document.querySelector("#startChat").addEventListener("click", async () => {
  const term = document.querySelector("#peerUsername").value.trim().replace(/^@/, "");
  if (!term) return;
  try {
    let targetUser = null;
    try {
      const direct = await api("/api/users/" + encodeURIComponent(term));
      targetUser = direct.user;
    } catch {
      const searchRes = await api("/api/users/search?q=" + encodeURIComponent(term));
      targetUser = (searchRes.users || [])[0] || null;
    }
    if (!targetUser) {
      toast("Kullanıcı bulunamadı.");
      return;
    }
    if (targetUser.id === currentUser.id) {
      toast("Kendinize mesaj gönderemezsiniz");
      return;
    }
    activePeer = targetUser;
    const existing = conversations.find(item => item.peer.id === activePeer.id);
    if (!existing) {
      conversations.push({ peer: activePeer, messages: [], unreadCount: 0 });
      sortConversations();
    }
    document.querySelector("#peerUsername").value = "";
    document.querySelector("#newModal").classList.remove("open");
    renderConversations();
    renderChat();
  } catch (error) {
    toast(error.message);
  }
});

init();
