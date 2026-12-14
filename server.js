const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const cloudinary = require("cloudinary").v2;
const multer = require("multer");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const { Pool } = require("pg");

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const host = "127.0.0.1";
const port = Number(process.env.PORT) || 3000;
const publicDir = __dirname;
const uploadsDir = path.join(publicDir, "assets", "uploads");
const UPLOADS_URL_PREFIX = "/assets/uploads/";
const dataFile = path.join(publicDir, "data.json");
const sessionsFile = path.join(publicDir, "sessions.json");
const DATABASE_URL = String(process.env.DATABASE_URL || "").trim();
const usePostgres = Boolean(DATABASE_URL);
const APP_STATE_DB_ID = 1;
const APP_STATE_SESSIONS_ID = 2;
const pgPool = usePostgres
  ? new Pool({
      connectionString: DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    })
  : null;

if (pgPool) {
  pgPool.on("error", error => {
    console.error("PostgreSQL bağlantı havuzu hatası:", error);
  });
}
const CLOUDINARY_TRANSFORM_TOKEN_RE = /^(?:w|h|c|q|f|g|ar|dpr|e|b|r|fl|t|x|y|z|l|u|o|a|bo|co|cs|dn|du|eo|if|pg|so|sp|vc)_[a-z0-9:._-]+$/i;

function isProfileAssetUrl(value) {
  if (typeof value !== "string" || !value) return false;
  const lower = value.toLowerCase();
  return (
    lower.includes("/avatars/") ||
    lower.includes("/banners/") ||
    /(?:^|\/)(?:avatar|banner)[-_]/.test(lower)
  );
}

function canonicalPhotoKey(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  const trimmed = value.trim();
  const publicId = extractCloudinaryPublicId(trimmed);
  if (publicId) return `cloudinary:${publicId.toLowerCase()}`;
  return trimmed.toLowerCase();
}

function dedupePhotosList(photos) {
  const seenIds = new Set();
  const seenImages = new Set();
  const result = [];
  for (const photo of Array.isArray(photos) ? photos : []) {
    if (!photo || typeof photo !== "object") continue;
    if (isProfileAssetUrl(photo.image)) continue;
    const photoId = typeof photo.id === "string" ? photo.id.trim() : "";
    if (!photoId || seenIds.has(photoId)) continue;
    const imageKey = canonicalPhotoKey(photo.image);
    if (imageKey && seenImages.has(imageKey)) continue;
    seenIds.add(photoId);
    if (imageKey) seenImages.add(imageKey);
    result.push(photo);
  }
  return result;
}

function normalizeDb(raw) {
  const state = raw && typeof raw === "object" ? raw : { users: [], photos: [] };
  state.photos = dedupePhotosList(state.photos || []);
  state.users = Array.isArray(state.users) ? state.users : [];
  state.photos.forEach(photo => {
    if (!["approved", "pending", "rejected", "removed"].includes(photo.status)) photo.status = "pending";
    if ("thumbnail" in photo) delete photo.thumbnail;
    photo.likes = Array.isArray(photo.likes) ? photo.likes : [];
    photo.savedBy = Array.isArray(photo.savedBy) ? photo.savedBy : [];
    photo.comments = Array.isArray(photo.comments) ? photo.comments : [];
    photo.comments.forEach(comment => {
      if (typeof comment.status !== "string") comment.status = "approved";
      comment.reports = Array.isArray(comment.reports) ? comment.reports : [];
      if (typeof comment.parentId !== "string") comment.parentId = "";
    });
    photo.reports = Array.isArray(photo.reports) ? photo.reports : [];
    if (typeof photo.profileVisible !== "boolean") photo.profileVisible = true;
  });
  state.users.forEach(user => {
    if (typeof user.savedPublic !== "boolean") user.savedPublic = true;
    if (typeof user.banner !== "string") user.banner = "";
    if (!Array.isArray(user.bannerHistory)) user.bannerHistory = user.banner ? [user.banner] : [];
    if (!Array.isArray(user.avatarHistory)) user.avatarHistory = user.avatar ? [user.avatar] : [];
    if (typeof user.showName !== "boolean") user.showName = true;
    if (typeof user.blocked !== "boolean") user.blocked = false;
    if (!Array.isArray(user.followers)) user.followers = [];
    if (!Array.isArray(user.following)) user.following = [];
  });
  state.messages = Array.isArray(state.messages) ? state.messages : [];
  state.profileReports = Array.isArray(state.profileReports) ? state.profileReports : [];
  state.notifications = Array.isArray(state.notifications) ? state.notifications : [];
  state.settings = state.settings && typeof state.settings === "object" ? state.settings : {};
  if (typeof state.settings.autoApprove !== "boolean") state.settings.autoApprove = false;
  return state;
}

function readLocalSeedData() {
  if (!fs.existsSync(dataFile)) {
    return normalizeDb({ users: [], photos: [] });
  }
  try {
    return normalizeDb(JSON.parse(fs.readFileSync(dataFile, "utf8")));
  } catch (error) {
    console.error("Yerel data.json okunamadı:", error);
    return normalizeDb({ users: [], photos: [] });
  }
}

let db = normalizeDb({ users: [], photos: [] });

const DEV_PASSWORD = process.env.DEV_PASSWORD || "taylan123";

function isAutoApproveEnabled() {
  return Boolean(db.settings && db.settings.autoApprove === true);
}

function verifyDevPassword(input) {
  const expected = Buffer.from(String(DEV_PASSWORD), "utf8");
  const actual = Buffer.from(String(input || ""), "utf8");
  if (expected.length === 0 || expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

const userSessions = new Map();
const adminSessions = new Map();

function applySessionsData(saved) {
  userSessions.clear();
  adminSessions.clear();
  if (!saved || typeof saved !== "object") return;
  if (Array.isArray(saved.users)) {
    saved.users.forEach(entry => {
      if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string") {
        userSessions.set(entry[0], entry[1]);
      }
    });
  }
  if (Array.isArray(saved.admins)) {
    saved.admins.forEach(token => {
      if (typeof token === "string") adminSessions.set(token, true);
    });
  }
}

function loadLocalSessions() {
  if (!fs.existsSync(sessionsFile)) return;
  try {
    const saved = JSON.parse(fs.readFileSync(sessionsFile, "utf8"));
    applySessionsData(saved);
  } catch {}
}

let sessionsSavePromise = Promise.resolve();
let sessionsSavePending = false;

function flushSessions() {
  if (sessionsSavePending) {
    return sessionsSavePromise;
  }
  sessionsSavePending = true;
  sessionsSavePromise = sessionsSavePromise.then(async () => {
    sessionsSavePending = false;
    const payload = {
      users: Array.from(userSessions.entries()),
      admins: Array.from(adminSessions.keys())
    };
    const serialized = JSON.stringify(payload);
    if (usePostgres) {
      await pgPool.query(
        "INSERT INTO app_state (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data",
        [APP_STATE_SESSIONS_ID, serialized]
      );
    } else {
      const tempFile = `${sessionsFile}.tmp`;
      await fs.promises.writeFile(tempFile, serialized);
      await fs.promises.rename(tempFile, sessionsFile);
    }
  }).catch(error => {
    sessionsSavePending = false;
    console.error("Oturum verisi yazma hatası:", error);
  });
  return sessionsSavePromise;
}

function saveSessions() {
  return flushSessions();
}

let dbSavePromise = Promise.resolve();
let dbSavePending = false;

function flushDb() {
  if (dbSavePending) {
    return dbSavePromise;
  }
  dbSavePending = true;
  dbSavePromise = dbSavePromise.then(async () => {
    dbSavePending = false;
    const serialized = JSON.stringify(db);
    if (usePostgres) {
      await pgPool.query(
        "INSERT INTO app_state (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data",
        [APP_STATE_DB_ID, serialized]
      );
    } else {
      const tempFile = `${dataFile}.tmp`;
      await fs.promises.writeFile(tempFile, serialized);
      await fs.promises.rename(tempFile, dataFile);
    }
  }).catch(error => {
    dbSavePending = false;
    console.error("Veritabanı yazma hatası:", error);
  });
  return dbSavePromise;
}

function saveDb() {
  return flushDb();
}

async function initStorage() {
  if (!usePostgres) {
    db = readLocalSeedData();
    loadLocalSessions();
    console.log(`Depolama modu: Yerel data.json (${db.users.length} kullanıcı, ${db.photos.length} görsel)`);
    return;
  }

  await pgPool.query(
    "CREATE TABLE IF NOT EXISTS app_state (id INT PRIMARY KEY, data JSONB NOT NULL)"
  );

  const result = await pgPool.query(
    "SELECT id, data FROM app_state WHERE id IN ($1, $2)",
    [APP_STATE_DB_ID, APP_STATE_SESSIONS_ID]
  );
  const rowsById = new Map(result.rows.map(row => [Number(row.id), row.data]));

  const existingDb = rowsById.get(APP_STATE_DB_ID);
  if (existingDb && typeof existingDb === "object") {
    db = normalizeDb(existingDb);
    console.log(`Depolama modu: PostgreSQL (${db.users.length} kullanıcı, ${db.photos.length} görsel)`);
  } else {
    const seedDb = readLocalSeedData();
    const insertResult = await pgPool.query(
      "INSERT INTO app_state (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING RETURNING data",
      [APP_STATE_DB_ID, JSON.stringify(seedDb)]
    );
    if (insertResult.rows.length > 0) {
      db = seedDb;
      console.log(`Depolama modu: PostgreSQL (data.json başlangıç verisi aktarıldı: ${db.users.length} kullanıcı, ${db.photos.length} görsel)`);
    } else {
      const fresh = await pgPool.query("SELECT data FROM app_state WHERE id = $1", [APP_STATE_DB_ID]);
      db = normalizeDb(fresh.rows[0]?.data || seedDb);
      console.log(`Depolama modu: PostgreSQL (${db.users.length} kullanıcı, ${db.photos.length} görsel)`);
    }
  }

  const existingSessions = rowsById.get(APP_STATE_SESSIONS_ID);
  if (existingSessions && typeof existingSessions === "object") {
    applySessionsData(existingSessions);
  } else {
    const emptySessions = { users: [], admins: [] };
    await pgPool.query(
      "INSERT INTO app_state (id, data) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING",
      [APP_STATE_SESSIONS_ID, JSON.stringify(emptySessions)]
    );
  }
}

const ALLOWED_CATEGORIES = ["Doğa", "Plaj", "Şehir", "Portre", "Mimari", "Seyahat"];

function isValidCategory(value) {
  return typeof value === "string" && ALLOWED_CATEGORIES.includes(value.trim());
}

const IMAGE_EXT_BY_MIME = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg"
};

const IMAGE_MIME_BY_EXT = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml"
};

function isSafeImageDataUrl(value, maxLength = 10 * 1024 * 1024) {
  return typeof value === "string" && value.length <= maxLength && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value);
}

function isRemoteImageUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim());
}

function isCloudinaryUrl(value) {
  return typeof value === "string" && /^https?:\/\/res\.cloudinary\.com\//i.test(value.trim());
}

function isUploadPath(value) {
  return typeof value === "string" && /^\/assets\/uploads\/[A-Za-z0-9._-]+$/.test(value) && !value.includes("..");
}

function isStoredImageUrl(value) {
  return isRemoteImageUrl(value) || isUploadPath(value);
}

function resolveUploadFilePath(uploadUrl) {
  if (!isUploadPath(uploadUrl)) return null;
  const filename = uploadUrl.slice(UPLOADS_URL_PREFIX.length);
  const resolved = path.resolve(uploadsDir, filename);
  if (!resolved.startsWith(`${uploadsDir}${path.sep}`)) return null;
  return resolved;
}

function hasStoredImage(value) {
  return isRemoteImageUrl(value) || isUploadPath(value) || (typeof value === "string" && value.startsWith("data:image/"));
}

function sanitizeUploadPrefix(prefix) {
  const cleaned = String(prefix || "img").replace(/[^a-zA-Z0-9_-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return cleaned.slice(0, 48) || "img";
}

function isCloudinaryConfigured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
}

function isCloudinaryTransformSegment(segment) {
  if (typeof segment !== "string" || !segment) return false;
  const tokens = segment.split(",");
  return tokens.length > 0 && tokens.every(token => CLOUDINARY_TRANSFORM_TOKEN_RE.test(token));
}

function buildCloudinaryThumbUrl(url) {
  if (!isCloudinaryUrl(url)) return "";
  const trimmed = url.trim();
  const marker = "/image/upload/";
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return trimmed;
  const prefix = trimmed.slice(0, idx + marker.length);
  const rest = trimmed.slice(idx + marker.length).replace(/^\/+/, "");
  if (!rest) return trimmed;
  const firstSegment = rest.split("/")[0];
  if (
    isCloudinaryTransformSegment(firstSegment) ||
    /^s--[A-Za-z0-9_-]+--$/.test(firstSegment)
  ) {
    return trimmed;
  }
  return `${prefix}w_600,c_limit,q_auto,f_auto/${rest}`;
}

function extractCloudinaryPublicId(url) {
  if (!isCloudinaryUrl(url)) return null;
  try {
    const parsed = new URL(url.trim());
    const marker = "/image/upload/";
    const idx = parsed.pathname.indexOf(marker);
    if (idx === -1) return null;
    const rest = parsed.pathname.slice(idx + marker.length);
    const segments = rest.split("/").filter(Boolean);
    let startIdx = 0;
    while (
      startIdx < segments.length &&
      (isCloudinaryTransformSegment(segments[startIdx]) || /^s--[A-Za-z0-9_-]+--$/.test(segments[startIdx]))
    ) {
      startIdx += 1;
    }
    const afterTransforms = segments.slice(startIdx);
    const versionIdx = afterTransforms.findIndex(seg => /^v\d+$/.test(seg));
    const idSegments = versionIdx >= 0 ? afterTransforms.slice(versionIdx + 1) : afterTransforms;
    if (!idSegments.length) return null;
    return idSegments.join("/").replace(/\.[a-z0-9]+$/i, "");
  } catch {
    return null;
  }
}

const cloudinaryStorage = new CloudinaryStorage({
  cloudinary,
  params: async (req, file) => ({
    folder: "pixel-stock",
    allowed_formats: ["jpg", "jpeg", "png", "webp", "gif"],
    public_id: `${sanitizeUploadPrefix(file?.fieldname || "photo")}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`
  })
});

const photoUploadMiddleware = multer({
  storage: cloudinaryStorage,
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file && typeof file.mimetype === "string" && /^image\/(?:png|jpeg|jpg|webp|gif)$/i.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Geçerli bir görsel seçin (PNG, JPG, WEBP veya GIF)."));
    }
  }
}).single("image");

function runMulter(middleware, request, response) {
  return new Promise((resolve, reject) => {
    middleware(request, response, err => {
      if (err) return reject(err);
      resolve();
    });
  });
}

async function uploadDataUrlToCloudinary(dataUrl, { folder = "pixel-stock", publicId } = {}) {
  if (!isCloudinaryConfigured()) {
    throw new Error("Cloudinary ortam değişkenleri tanımlı değil.");
  }
  const options = {
    folder,
    resource_type: "image"
  };
  if (publicId) options.public_id = sanitizeUploadPrefix(publicId);
  const result = await cloudinary.uploader.upload(dataUrl, options);
  if (!result || !result.secure_url) {
    throw new Error("Cloudinary yüklemesi başarısız oldu.");
  }
  return result.secure_url;
}

function isUploadReferencedInDb(uploadUrl) {
  if (!isStoredImageUrl(uploadUrl)) return false;
  const targetPublicId = extractCloudinaryPublicId(uploadUrl);
  const matches = value => {
    if (!value) return false;
    if (value === uploadUrl) return true;
    if (targetPublicId && isCloudinaryUrl(value)) {
      return extractCloudinaryPublicId(value) === targetPublicId;
    }
    return false;
  };
  for (const user of db.users) {
    if (matches(user.avatar) || matches(user.banner)) return true;
    if (Array.isArray(user.avatarHistory) && user.avatarHistory.some(matches)) return true;
    if (Array.isArray(user.bannerHistory) && user.bannerHistory.some(matches)) return true;
  }
  for (const photo of db.photos) {
    if (matches(photo.image) || matches(photo.thumbnail)) return true;
  }
  return false;
}

function removeUnreferencedUpload(uploadUrl) {
  if (!isStoredImageUrl(uploadUrl) || isUploadReferencedInDb(uploadUrl)) return;
  if (isCloudinaryUrl(uploadUrl)) {
    if (!isCloudinaryConfigured()) return;
    const publicId = extractCloudinaryPublicId(uploadUrl);
    if (!publicId) return;
    cloudinary.uploader.destroy(publicId, { invalidate: true }).catch(() => {});
    return;
  }
  const filePath = resolveUploadFilePath(uploadUrl);
  if (!filePath) return;
  fs.promises.unlink(filePath).catch(() => {});
}

const MEDIA_CACHE_MAX_BYTES = 48 * 1024 * 1024;
const mediaCache = new Map();
let mediaCacheBytes = 0;

function parseDataUrlFast(dataUrl) {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return null;
  const marker = ";base64,";
  const sep = dataUrl.indexOf(marker);
  if (sep <= 5 || sep > 64) return null;
  const contentType = dataUrl.slice(5, sep).toLowerCase();
  if (!/^image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)$/i.test(contentType)) return null;
  const base64 = dataUrl.slice(sep + marker.length);
  if (!base64) return null;
  return { contentType, base64 };
}

function getCachedMedia(cacheKey, source) {
  if (typeof source !== "string" || !source) return null;
  const existing = mediaCache.get(cacheKey);
  if (existing && existing.sourceRef === source) {
    mediaCache.delete(cacheKey);
    mediaCache.set(cacheKey, existing);
    return existing;
  }
  let contentType = "";
  let buffer = null;
  if (isUploadPath(source)) {
    const filePath = resolveUploadFilePath(source);
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      buffer = fs.readFileSync(filePath);
    } catch {
      return null;
    }
    contentType = IMAGE_MIME_BY_EXT[path.extname(filePath).toLowerCase()] || "application/octet-stream";
  } else {
    const parsed = parseDataUrlFast(source);
    if (!parsed) return null;
    contentType = parsed.contentType;
    buffer = Buffer.from(parsed.base64, "base64");
  }
  if (!buffer || !buffer.length) return null;
  const etag = `"${crypto.createHash("sha1").update(buffer).digest("base64url").slice(0, 16)}"`;
  const entry = { sourceRef: source, contentType, buffer, etag };
  if (existing) {
    mediaCacheBytes -= existing.buffer.length;
    mediaCache.delete(cacheKey);
  }
  if (buffer.length <= 12 * 1024 * 1024) {
    mediaCache.set(cacheKey, entry);
    mediaCacheBytes += buffer.length;
    while (mediaCacheBytes > MEDIA_CACHE_MAX_BYTES && mediaCache.size > 1) {
      const oldestKey = mediaCache.keys().next().value;
      const oldest = mediaCache.get(oldestKey);
      mediaCache.delete(oldestKey);
      if (oldest) mediaCacheBytes -= oldest.buffer.length;
    }
  }
  return entry;
}

function invalidateMediaCache(prefix) {
  for (const [key, entry] of mediaCache.entries()) {
    if (key.startsWith(prefix)) {
      mediaCacheBytes -= entry.buffer.length;
      mediaCache.delete(key);
    }
  }
}

function sendCachedMedia(request, response, entry, cacheControl) {
  if (request.headers["if-none-match"] === entry.etag) {
    response.writeHead(304, {
      "ETag": entry.etag,
      "Cache-Control": cacheControl
    });
    response.end();
    return;
  }
  response.writeHead(200, {
    "Content-Type": entry.contentType,
    "Content-Length": entry.buffer.length,
    "ETag": entry.etag,
    "Cache-Control": cacheControl
  });
  response.end(entry.buffer);
}

async function revokeUserSessions(userId) {
  let changed = false;
  for (const [token, sessionUserId] of userSessions.entries()) {
    if (sessionUserId === userId) {
      userSessions.delete(token);
      changed = true;
    }
  }
  if (changed) await saveSessions();
}

function id(prefix) {
  return `${prefix}-${crypto.randomBytes(8).toString("hex")}`;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, hash: crypto.pbkdf2Sync(password, salt, 10000, 32, "sha256").toString("hex") };
}

function verifyPassword(password, record) {
  if (!record || typeof record.salt !== "string" || typeof record.hash !== "string" || !/^[0-9a-f]+$/i.test(record.hash)) {
    return false;
  }
  const hash = hashPassword(password, record.salt).hash;
  const expected = Buffer.from(record.hash, "hex");
  const actual = Buffer.from(hash, "hex");
  if (expected.length === 0 || expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function sendJson(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    request.on("data", chunk => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > 12 * 1024 * 1024) {
        fail(new Error("Dosya boyutu limiti aşıldı."));
        request.destroy();
        return;
      }
      chunks.push(buf);
    });
    request.on("error", () => fail(new Error("İstek okunamadı.")));
    request.on("aborted", () => fail(new Error("İstek iptal edildi.")));
    request.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const body = Buffer.concat(chunks).toString("utf8");
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Geçersiz JSON"));
      }
    });
  });
}

function getCookie(request, name) {
  const match = (request.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function setCookie(response, name, token) {
  response.setHeader("Set-Cookie", `${name}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax`);
}

function clearCookie(response, name) {
  response.setHeader("Set-Cookie", `${name}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
}

function publicUser(user, includePrivate = false) {
  const result = {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.bio || "",
    avatar: user.avatar || "",
    banner: user.banner || "",
    savedPublic: user.savedPublic !== false,
    showName: user.showName !== false,
    blocked: user.blocked === true,
    followerCount: Array.isArray(user.followers) ? user.followers.length : 0,
    followingCount: Array.isArray(user.following) ? user.following.length : 0
  };
  if (includePrivate) {
    result.email = user.email;
    result.avatarHistory = Array.isArray(user.avatarHistory) ? user.avatarHistory : [];
    result.bannerHistory = Array.isArray(user.bannerHistory) ? user.bannerHistory : [];
  }
  return result;
}

function getUserAvatarUrl(user) {
  if (!user || !user.avatar) return "";
  if (!user.avatar.startsWith("data:")) return user.avatar;
  const sig = `${user.avatar.length}-${user.avatar.slice(-12).replace(/[^a-zA-Z0-9]/g, "")}`;
  return `/api/users/${encodeURIComponent(user.id)}/avatar?v=${sig}`;
}

function adminUserSummary(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    avatar: getUserAvatarUrl(user),
    status: user.status,
    blocked: user.blocked === true,
    createdAt: user.createdAt,
    followerCount: Array.isArray(user.followers) ? user.followers.length : 0,
    followingCount: Array.isArray(user.following) ? user.following.length : 0
  };
}

function publicComment(comment, usersById = null) {
  const isAdminComment = comment.userId === "admin";
  const author = isAdminComment
    ? null
    : (usersById ? usersById.get(comment.userId) : db.users.find(user => user.id === comment.userId));
  const username = isAdminComment ? "Pixel Stock" : (author?.username || comment.username || "");
  const name = isAdminComment ? "Pixel Stock" : (author?.name || comment.name || username);
  const avatar = isAdminComment ? "/assets/favicon.svg" : getUserAvatarUrl(author);
  const profileUrl = !isAdminComment && username ? `/profile.html?u=${encodeURIComponent(username)}` : "";
  return {
    id: comment.id,
    parentId: typeof comment.parentId === "string" ? comment.parentId : "",
    userId: comment.userId,
    name,
    username,
    avatar,
    profileUrl,
    isAdmin: isAdminComment,
    text: comment.text,
    createdAt: comment.createdAt
  };
}

function getPhotoImageUrl(photo) {
  if (!photo || !photo.image) return "";
  if (isRemoteImageUrl(photo.image)) return photo.image;
  return `/api/photos/${encodeURIComponent(photo.id)}/image?size=full`;
}

function getPhotoThumbUrl(photo) {
  if (!photo || !photo.image) return "";
  if (isCloudinaryUrl(photo.image)) return buildCloudinaryThumbUrl(photo.image);
  if (isRemoteImageUrl(photo.image)) return photo.image;
  return `/api/photos/${encodeURIComponent(photo.id)}/image?size=thumb`;
}

function publicPhoto(photo, usersById = null) {
  const thumbUrl = getPhotoThumbUrl(photo);
  const imageUrl = getPhotoImageUrl(photo);
  const owner = usersById ? usersById.get(photo.ownerId) : db.users.find(user => user.id === photo.ownerId);
  const ownerUsername = owner?.username || "";
  const safeTitle = String(photo.title || "").trim() || "Adsız Görsel";
  return {
    id: photo.id,
    title: safeTitle,
    category: photo.category,
    description: photo.description || "",
    image: thumbUrl,
    thumbUrl,
    imageUrl,
    hasThumbnail: true,
    height: photo.height,
    status: photo.status,
    ownerId: photo.ownerId,
    createdAt: photo.createdAt,
    profileVisible: photo.profileVisible !== false,
    likeCount: Array.isArray(photo.likes) ? photo.likes.length : 0,
    comments: Array.isArray(photo.comments)
      ? photo.comments
          .filter(comment => comment.status === "approved")
          .map(comment => publicComment(comment, usersById))
      : [],
    ownerName: owner?.name || ownerUsername || "Pixel Stock",
    ownerUsername,
    ownerAvatar: getUserAvatarUrl(owner),
    ownerProfileUrl: ownerUsername ? `/profile.html?u=${encodeURIComponent(ownerUsername)}` : ""
  };
}

function getUser(request) {
  const token = getCookie(request, "pixel_session");
  const userId = token ? userSessions.get(token) : null;
  return userId ? db.users.find(user => user.id === userId && user.status === "approved" && !user.blocked) : null;
}

function isAdmin(request) {
  const token = getCookie(request, "pixel_admin");
  return Boolean(token && adminSessions.has(token));
}

function getActor(request) {
  const user = getUser(request);
  if (user) return { ...user, isAdminActor: false };
  if (isAdmin(request)) return { id: "admin", name: "Pixel Stock", username: "Pixel Stock", isAdminActor: true };
  return null;
}

function findInteractivePhoto(photoId, actor) {
  return db.photos.find(item => item.id === photoId && (actor?.isAdminActor || item.status === "approved"));
}

const ADMIN_PEER = {
  id: "admin",
  name: "Pixel Stock",
  username: "Pixel Stock",
  avatar: "/assets/favicon.svg",
  isAdmin: true
};

function isMessageDeletedFor(message, userId) {
  return Array.isArray(message.deletedBy) && message.deletedBy.includes(userId);
}

function getVisibleConversationMessages(userId, peerId) {
  return db.messages
    .filter(message =>
      ((message.fromId === userId && message.toId === peerId) ||
        (message.fromId === peerId && message.toId === userId)) &&
      !isMessageDeletedFor(message, userId)
    )
    .sort((a, b) => a.createdAt - b.createdAt);
}

async function deleteConversationForUser(userId, peerId) {
  let changed = false;
  db.messages.forEach(message => {
    const inConversation =
      (message.fromId === userId && message.toId === peerId) ||
      (message.fromId === peerId && message.toId === userId);
    if (!inConversation) return;
    if (!Array.isArray(message.deletedBy)) {
      message.deletedBy = [];
    }
    if (!message.deletedBy.includes(userId)) {
      message.deletedBy.push(userId);
      changed = true;
    }
    if (message.toId === userId && message.read === false) {
      message.read = true;
      changed = true;
    }
  });

  const beforeCount = db.messages.length;
  db.messages = db.messages.filter(message => {
    if (!Array.isArray(message.deletedBy)) return true;
    return !(message.deletedBy.includes(message.fromId) && message.deletedBy.includes(message.toId));
  });
  const permanentlyDeletedCount = beforeCount - db.messages.length;

  if (changed || permanentlyDeletedCount > 0) {
    await saveDb();
  }
  return { changed, permanentlyDeletedCount };
}

function getUnreadMessageCount(userId) {
  if (!userId) return 0;
  return db.messages.filter(message => message.toId === userId && message.read === false && !isMessageDeletedFor(message, userId)).length;
}

function createNotification({ userId, type, actorId, photoId = "", photoTitle = "", commentId = "", preview = "" }) {
  if (!userId || userId === "admin" || userId === actorId) return null;
  const recipient = db.users.find(item => item.id === userId && item.status === "approved" && !item.blocked);
  if (!recipient && type !== "message") return null;
  const notif = {
    id: id("notif"),
    userId,
    type,
    actorId,
    photoId: String(photoId || ""),
    photoTitle: String(photoTitle || ""),
    commentId: String(commentId || ""),
    preview: String(preview || "").slice(0, 140),
    read: false,
    createdAt: Date.now()
  };
  db.notifications.push(notif);
  const userNotifs = db.notifications.filter(item => item.userId === userId);
  if (userNotifs.length > 120) {
    const dropIds = new Set(
      userNotifs
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(120)
        .map(item => item.id)
    );
    db.notifications = db.notifications.filter(item => !dropIds.has(item.id));
  }
  return notif;
}

function getUnreadNotificationCount(userId) {
  if (!userId) return 0;
  return db.notifications.filter(item => item.userId === userId && item.read === false).length;
}

function getUsersFollowing(actorId) {
  if (!actorId) return [];
  return db.users.filter(item =>
    item.id !== actorId &&
    item.status === "approved" &&
    !item.blocked &&
    Array.isArray(item.following) &&
    item.following.includes(actorId)
  );
}

function publicNotification(notif, usersById = null, photosById = null) {
  const isAdminActor = notif.actorId === "admin";
  const actor = isAdminActor
    ? ADMIN_PEER
    : (usersById ? usersById.get(notif.actorId) : db.users.find(item => item.id === notif.actorId));
  const actorUsername = isAdminActor ? "Pixel Stock" : (actor?.username || "");
  const actorName = isAdminActor ? "Pixel Stock" : (actor?.name || actorUsername || "Kullanıcı");
  const actorAvatar = isAdminActor ? "/assets/favicon.svg" : getUserAvatarUrl(actor);
  const actorProfileUrl = !isAdminActor && actorUsername ? `/profile.html?u=${encodeURIComponent(actorUsername)}` : "";
  const photo = notif.photoId
    ? (photosById ? photosById.get(notif.photoId) : db.photos.find(item => item.id === notif.photoId))
    : null;
  const photoThumb = photo && photo.status === "approved"
    ? getPhotoThumbUrl(photo)
    : "";
  return {
    id: notif.id,
    type: notif.type,
    read: Boolean(notif.read),
    createdAt: notif.createdAt,
    actorId: notif.actorId,
    actorName,
    actorUsername,
    actorAvatar,
    actorIsAdmin: isAdminActor,
    actorProfileUrl,
    photoId: notif.photoId || "",
    photoTitle: photo?.title || notif.photoTitle || "",
    photoThumb,
    preview: notif.preview || ""
  };
}

function publicFollowUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.bio || "",
    avatar: getUserAvatarUrl(user),
    showName: user.showName !== false
  };
}

function ensureWelcomeMessage(userId) {
  if (!userId) return false;
  const exists = db.messages.some(message => message.fromId === "admin" && message.toId === userId);
  if (exists) return false;
  const text = "Pixel Stock ailesi olarak sizlere hoş geldin demek istiyoruz. Hemen ilk fotoğrafınızı yükleyebilirsiniz.";
  db.messages.push({
    id: id("message"),
    fromId: "admin",
    toId: userId,
    text,
    action: { label: "Fotoğraf Yükle", url: "/?tab=upload" },
    read: false,
    createdAt: Date.now()
  });
  createNotification({
    userId,
    type: "message",
    actorId: "admin",
    preview: text
  });
  return true;
}

function getAdminConversations(usersById = null) {
  const peerIds = [...new Set(
    db.messages
      .filter(message => (message.fromId === "admin" || message.toId === "admin") && !isMessageDeletedFor(message, "admin"))
      .map(message => (message.fromId === "admin" ? message.toId : message.fromId))
  )];
  return peerIds.map(peerId => {
    const found = usersById ? usersById.get(peerId) : db.users.find(item => item.id === peerId);
    if (!found) return null;
    const messages = getVisibleConversationMessages("admin", peerId);
    const unreadCount = messages.filter(message => message.fromId === peerId && message.toId === "admin" && message.read === false).length;
    return {
      peer: adminUserSummary(found),
      messages,
      unreadCount
    };
  }).filter(Boolean).sort((a, b) => (b.messages.at(-1)?.createdAt || 0) - (a.messages.at(-1)?.createdAt || 0));
}

async function handleApi(request, response, url) {
  if (url === "/api/session" && request.method === "GET") {
    const user = getUser(request);
    return sendJson(response, 200, {
      user: user ? publicUser(user, true) : null,
      unreadMessages: user ? getUnreadMessageCount(user.id) : 0,
      unreadNotifications: user ? getUnreadNotificationCount(user.id) : 0
    });
  }
  if (url === "/api/notifications" && request.method === "GET") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const usersById = new Map(db.users.map(item => [item.id, item]));
    const photosById = new Map(db.photos.map(item => [item.id, item]));
    const notifications = db.notifications
      .filter(item => item.userId === user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50)
      .map(item => publicNotification(item, usersById, photosById));
    return sendJson(response, 200, {
      notifications,
      unreadNotifications: getUnreadNotificationCount(user.id)
    });
  }
  if (url === "/api/notifications/read" && request.method === "POST") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const body = await readJson(request);
    const targetId = typeof body.id === "string" ? body.id.trim() : "";
    const markAll = body.all === true || !targetId;
    let updated = false;
    db.notifications.forEach(item => {
      if (item.userId !== user.id || item.read) return;
      if (markAll || item.id === targetId) {
        item.read = true;
        updated = true;
      }
    });
    if (updated) await saveDb();
    return sendJson(response, 200, {
      ok: true,
      unreadNotifications: getUnreadNotificationCount(user.id)
    });
  }
  if (url === "/api/notifications" && request.method === "DELETE") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const before = db.notifications.length;
    db.notifications = db.notifications.filter(item => item.userId !== user.id);
    if (db.notifications.length !== before) await saveDb();
    return sendJson(response, 200, { ok: true, unreadNotifications: 0 });
  }
  const notifDeleteMatch = url.match(/^\/api\/notifications\/([^/]+)$/);
  if (notifDeleteMatch && request.method === "DELETE") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const targetId = decodeURIComponent(notifDeleteMatch[1]);
    const before = db.notifications.length;
    db.notifications = db.notifications.filter(item => !(item.id === targetId && item.userId === user.id));
    if (db.notifications.length !== before) await saveDb();
    return sendJson(response, 200, {
      ok: true,
      unreadNotifications: getUnreadNotificationCount(user.id)
    });
  }
  if (url === "/api/admin/session" && request.method === "GET") {
    return sendJson(response, 200, { admin: isAdmin(request), autoApprove: isAutoApproveEnabled() });
  }
  if (url === "/api/admin/auto-approve" && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const body = await readJson(request);
    if (!verifyDevPassword(body.password)) {
      return sendJson(response, 403, { error: "Geliştirici şifresi hatalı." });
    }
    const nextState = typeof body.enabled === "boolean" ? body.enabled : !isAutoApproveEnabled();
    db.settings = db.settings && typeof db.settings === "object" ? db.settings : {};
    db.settings.autoApprove = nextState;
    await saveDb();
    return sendJson(response, 200, { ok: true, autoApprove: db.settings.autoApprove });
  }
  if (url === "/api/photos" && request.method === "GET") {
    const viewer = getUser(request);
    const queryIndex = request.url.indexOf("?");
    const search = queryIndex >= 0 ? new URLSearchParams(request.url.slice(queryIndex)) : null;
    const requestedLimit = Number(search?.get("limit"));
    const limit = Number.isInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 200)
      : 100;
    const usersById = new Map(db.users.map(user => [user.id, user]));
    const approvedPhotos = dedupePhotosList(
      db.photos.filter(photo =>
        photo.status === "approved" &&
        hasStoredImage(photo.image) &&
        !isProfileAssetUrl(photo.image)
      )
    )
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, limit)
      .map(photo => ({
        ...publicPhoto(photo, usersById),
        liked: Boolean(viewer && Array.isArray(photo.likes) && photo.likes.includes(viewer.id)),
        saved: Boolean(viewer && Array.isArray(photo.savedBy) && photo.savedBy.includes(viewer.id))
      }));
    return sendJson(response, 200, approvedPhotos);
  }
  if (url === "/api/auth/signup" && request.method === "POST") {
    const body = await readJson(request);
    const name = String(body.name || "").trim();
    const username = String(body.username || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!name || !/^[A-Za-z0-9_]{3,20}$/.test(username) || !/^\S+@\S+\.\S+$/.test(email) || password.length < 6) {
      return sendJson(response, 400, { error: "Bilgileri kontrol edip tekrar deneyin." });
    }
    if (db.users.some(user => user.username.toLowerCase() === username.toLowerCase() || user.email === email)) {
      return sendJson(response, 409, { error: "Bu kullanıcı adı veya e-posta zaten kayıtlı." });
    }
    const newUserId = id("user");
    const autoApproved = isAutoApproveEnabled();
    db.users.push({
      id: newUserId,
      name,
      username,
      email,
      ...hashPassword(password),
      bio: "",
      avatar: "",
      banner: "",
      avatarHistory: [],
      bannerHistory: [],
      savedPublic: true,
      showName: true,
      blocked: false,
      followers: [],
      following: [],
      status: autoApproved ? "approved" : "pending",
      createdAt: Date.now()
    });
    ensureWelcomeMessage(newUserId);
    await saveDb();
    return sendJson(response, 201, {
      message: autoApproved ? "Kayıt tamamlandı, giriş yapabilirsiniz." : "Kayıt başvurunuz alındı.",
      approved: autoApproved
    });
  }
  if (url === "/api/auth/login" && request.method === "POST") {
    const body = await readJson(request);
    const login = String(body.login || "").trim();
    const password = String(body.password || "");
    if (login.toLowerCase() === "admin") {
      if (password !== (process.env.ADMIN_PASSWORD || "admin123")) return sendJson(response, 401, { error: "Giriş bilgileri hatalı." });
      const token = crypto.randomBytes(24).toString("hex");
      adminSessions.set(token, true);
      await saveSessions();
      setCookie(response, "pixel_admin", token);
      return sendJson(response, 200, { admin: true });
    }
    const loginKey = login.toLowerCase();
    const usernameKey = loginKey.startsWith("@") ? loginKey.slice(1) : loginKey;
    const user = db.users.find(item =>
      String(item.username || "").toLowerCase() === usernameKey ||
      String(item.email || "").toLowerCase() === loginKey
    );
    if (!user || !verifyPassword(password, user)) return sendJson(response, 401, { error: "Giriş bilgileri hatalı." });
    if (user.blocked) return sendJson(response, 403, { error: "Bu hesap engellenmiştir." });
    if (user.status === "pending") return sendJson(response, 403, { error: "Hesabınız henüz admin onayından geçmedi." });
    if (user.status === "rejected") return sendJson(response, 403, { error: "Bu kayıt reddedildi." });
    const token = crypto.randomBytes(24).toString("hex");
    userSessions.set(token, user.id);
    await saveSessions();
    setCookie(response, "pixel_session", token);
    return sendJson(response, 200, {
      user: publicUser(user, true),
      unreadMessages: getUnreadMessageCount(user.id),
      unreadNotifications: getUnreadNotificationCount(user.id)
    });
  }
  if (url === "/api/auth/logout" && request.method === "POST") {
    const token = getCookie(request, "pixel_session");
    if (token) {
      userSessions.delete(token);
      await saveSessions();
    }
    clearCookie(response, "pixel_session");
    return sendJson(response, 200, { ok: true });
  }
  if (url === "/api/profile" && request.method === "PUT") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    const body = await readJson(request);
    const name = String(body.name || "").trim();
    const username = String(body.username || "").trim();
    if (!name || !/^[A-Za-z0-9_]{3,20}$/.test(username)) return sendJson(response, 400, { error: "Profil bilgileri geçersiz." });
    if (db.users.some(item => item.id !== user.id && item.username.toLowerCase() === username.toLowerCase())) return sendJson(response, 409, { error: "Bu kullanıcı adı kullanılıyor." });
    user.name = name;
    user.username = username;
    user.bio = String(body.bio || "").slice(0, 500);
    const oldAvatar = user.avatar;
    const oldBanner = user.banner;
    let trimmedHistory = [];
    if (typeof body.avatar === "string" && body.avatar !== "") {
      let nextAvatar = "";
      if (isSafeImageDataUrl(body.avatar, 3 * 1024 * 1024)) {
        try {
          nextAvatar = await uploadDataUrlToCloudinary(body.avatar, {
            folder: "pixel-stock/avatars",
            publicId: `avatar-${user.id}-${Date.now()}`
          });
        } catch (err) {
          console.error("Cloudinary avatar yükleme hatası:", err);
          return sendJson(response, 502, { error: "Profil fotoğrafı Cloudinary'ye yüklenemedi." });
        }
      } else if (isStoredImageUrl(body.avatar) && (body.avatar === user.avatar || (Array.isArray(user.avatarHistory) && user.avatarHistory.includes(body.avatar)))) {
        nextAvatar = body.avatar;
      }
      if (!nextAvatar) {
        return sendJson(response, 400, { error: "Geçersiz veya çok büyük profil fotoğrafı." });
      }
      user.avatar = nextAvatar;
      invalidateMediaCache(`avatar:${user.id}`);
      user.avatarHistory = Array.isArray(user.avatarHistory) ? user.avatarHistory : [];
      if (typeof body.avatarOriginal === "string" && body.avatarOriginal !== "") {
        let nextAvatarOriginal = "";
        if (isSafeImageDataUrl(body.avatarOriginal, 5 * 1024 * 1024)) {
          try {
            nextAvatarOriginal = await uploadDataUrlToCloudinary(body.avatarOriginal, {
              folder: "pixel-stock/avatars",
              publicId: `avatar-orig-${user.id}-${Date.now()}`
            });
          } catch (err) {
            console.error("Cloudinary orijinal avatar yükleme hatası:", err);
            return sendJson(response, 502, { error: "Orijinal profil fotoğrafı Cloudinary'ye yüklenemedi." });
          }
        } else if (isStoredImageUrl(body.avatarOriginal) && user.avatarHistory.includes(body.avatarOriginal)) {
          nextAvatarOriginal = body.avatarOriginal;
        }
        if (!nextAvatarOriginal) {
          return sendJson(response, 400, { error: "Geçersiz veya çok büyük orijinal profil fotoğrafı." });
        }
        const merged = [
          nextAvatarOriginal,
          ...user.avatarHistory.filter(item => item !== nextAvatarOriginal)
        ];
        trimmedHistory.push(...merged.slice(20));
        user.avatarHistory = merged.slice(0, 20);
      } else if (!user.avatarHistory.includes(nextAvatar)) {
        user.avatarHistory.unshift(nextAvatar);
        trimmedHistory.push(...user.avatarHistory.slice(20));
        user.avatarHistory = user.avatarHistory.slice(0, 20);
      }
    }
    if (typeof body.banner === "string" && body.banner !== "") {
      let nextBanner = "";
      if (isSafeImageDataUrl(body.banner, 5 * 1024 * 1024)) {
        try {
          nextBanner = await uploadDataUrlToCloudinary(body.banner, {
            folder: "pixel-stock/banners",
            publicId: `banner-${user.id}-${Date.now()}`
          });
        } catch (err) {
          console.error("Cloudinary banner yükleme hatası:", err);
          return sendJson(response, 502, { error: "Banner görseli Cloudinary'ye yüklenemedi." });
        }
      } else if (isStoredImageUrl(body.banner) && (body.banner === user.banner || (Array.isArray(user.bannerHistory) && user.bannerHistory.includes(body.banner)))) {
        nextBanner = body.banner;
      }
      if (!nextBanner) {
        return sendJson(response, 400, { error: "Geçersiz veya çok büyük banner görseli." });
      }
      user.banner = nextBanner;
      user.bannerHistory = Array.isArray(user.bannerHistory) ? user.bannerHistory : [];
      if (typeof body.bannerOriginal === "string" && body.bannerOriginal !== "") {
        let nextBannerOriginal = "";
        if (isSafeImageDataUrl(body.bannerOriginal, 5 * 1024 * 1024)) {
          try {
            nextBannerOriginal = await uploadDataUrlToCloudinary(body.bannerOriginal, {
              folder: "pixel-stock/banners",
              publicId: `banner-orig-${user.id}-${Date.now()}`
            });
          } catch (err) {
            console.error("Cloudinary orijinal banner yükleme hatası:", err);
            return sendJson(response, 502, { error: "Orijinal banner görseli Cloudinary'ye yüklenemedi." });
          }
        } else if (isStoredImageUrl(body.bannerOriginal) && user.bannerHistory.includes(body.bannerOriginal)) {
          nextBannerOriginal = body.bannerOriginal;
        }
        if (!nextBannerOriginal) {
          return sendJson(response, 400, { error: "Geçersiz veya çok büyük orijinal banner görseli." });
        }
        const merged = [
          nextBannerOriginal,
          ...user.bannerHistory.filter(item => item !== nextBannerOriginal)
        ];
        trimmedHistory.push(...merged.slice(20));
        user.bannerHistory = merged.slice(0, 20);
      } else if (!user.bannerHistory.includes(nextBanner)) {
        user.bannerHistory.unshift(nextBanner);
        trimmedHistory.push(...user.bannerHistory.slice(20));
        user.bannerHistory = user.bannerHistory.slice(0, 20);
      }
    }
    if (typeof body.savedPublic === "boolean") user.savedPublic = body.savedPublic;
    if (typeof body.showName === "boolean") user.showName = body.showName;
    if (oldAvatar && oldAvatar !== user.avatar) removeUnreferencedUpload(oldAvatar);
    if (oldBanner && oldBanner !== user.banner) removeUnreferencedUpload(oldBanner);
    trimmedHistory.forEach(removeUnreferencedUpload);
    await saveDb();
    return sendJson(response, 200, { user: publicUser(user, true) });
  }
  if (url === "/api/profile/history" && request.method === "DELETE") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    const body = await readJson(request);
    const type = body.type === "avatar" || body.type === "banner" ? body.type : "";
    const index = Number(body.index);
    if (!type || !Number.isInteger(index) || index < 0) {
      return sendJson(response, 400, { error: "Geçersiz geçmiş görsel isteği." });
    }
    const key = type === "avatar" ? "avatarHistory" : "bannerHistory";
    const list = Array.isArray(user[key]) ? user[key] : [];
    if (index >= list.length) {
      return sendJson(response, 404, { error: "Görsel geçmişte bulunamadı." });
    }
    const [removed] = list.splice(index, 1);
    user[key] = list;
    removeUnreferencedUpload(removed);
    await saveDb();
    return sendJson(response, 200, { user: publicUser(user, true) });
  }
  if (url === "/api/account" && request.method === "PUT") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    const body = await readJson(request);
    if (typeof body.email === "string") {
      const email = body.email.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) return sendJson(response, 400, { error: "Geçerli bir e-posta girin." });
      if (db.users.some(item => item.id !== user.id && item.email === email)) return sendJson(response, 409, { error: "Bu e-posta kullanılıyor." });
      user.email = email;
    }
    if (typeof body.username === "string") {
      const username = body.username.trim();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return sendJson(response, 400, { error: "Geçersiz kullanıcı adı." });
      if (db.users.some(item => item.id !== user.id && item.username.toLowerCase() === username.toLowerCase())) return sendJson(response, 409, { error: "Bu kullanıcı adı kullanılıyor." });
      user.username = username;
    }
    if (typeof body.password === "string" && body.password) {
      if (body.password.length < 6) return sendJson(response, 400, { error: "Yeni şifre en az 6 karakter olmalı." });
      Object.assign(user, hashPassword(body.password));
    }
    await saveDb();
    return sendJson(response, 200, { user: publicUser(user, true) });
  }
  if (url === "/api/account" && request.method === "DELETE") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    const body = await readJson(request);
    if (body.confirm !== true) return sendJson(response, 400, { error: "Hesap silme onayı eksik." });
    const candidateUploads = [
      user.avatar,
      user.banner,
      ...(Array.isArray(user.avatarHistory) ? user.avatarHistory : []),
      ...(Array.isArray(user.bannerHistory) ? user.bannerHistory : []),
      ...db.photos.filter(photo => photo.ownerId === user.id).flatMap(photo => [photo.image, photo.thumbnail])
    ];
    db.users = db.users.filter(item => item.id !== user.id);
    db.photos = db.photos.filter(photo => photo.ownerId !== user.id);
    db.photos.forEach(photo => {
      photo.likes = (photo.likes || []).filter(id => id !== user.id);
      photo.savedBy = (photo.savedBy || []).filter(id => id !== user.id);
    });
    db.messages = db.messages.filter(message => message.fromId !== user.id && message.toId !== user.id);
    db.notifications = db.notifications.filter(notif => notif.userId !== user.id && notif.actorId !== user.id);
    db.profileReports = db.profileReports.filter(report => report.userId !== user.id && report.reporterId !== user.id);
    db.users.forEach(item => {
      item.followers = (item.followers || []).filter(id => id !== user.id);
      item.following = (item.following || []).filter(id => id !== user.id);
    });
    candidateUploads.forEach(removeUnreferencedUpload);
    await revokeUserSessions(user.id);
    await saveDb();
    clearCookie(response, "pixel_session");
    return sendJson(response, 200, { deleted: true });
  }
  const followMatch = url.match(/^\/api\/users\/([^/]+)\/follow$/);
  if (followMatch && request.method === "POST") {
    const viewer = getUser(request);
    if (!viewer) return sendJson(response, 401, { error: "Takip etmek için giriş yapın." });
    const targetParam = decodeURIComponent(followMatch[1]);
    const target = db.users.find(user => (user.id === targetParam || user.username.toLowerCase() === targetParam.toLowerCase()) && user.status === "approved" && !user.blocked);
    if (!target || target.id === viewer.id) return sendJson(response, 404, { error: "Kullanıcı bulunamadı." });
    target.followers = Array.isArray(target.followers) ? target.followers : [];
    viewer.following = Array.isArray(viewer.following) ? viewer.following : [];
    const following = target.followers.includes(viewer.id);
    target.followers = following ? target.followers.filter(id => id !== viewer.id) : [...target.followers, viewer.id];
    viewer.following = following ? viewer.following.filter(id => id !== target.id) : [...viewer.following, target.id];
    await saveDb();
    const activeFollowerCount = target.followers.filter(fid => db.users.some(u => u.id === fid && u.status === "approved" && !u.blocked)).length;
    return sendJson(response, 200, { following: !following, followerCount: activeFollowerCount });
  }
  if (url === "/api/messages/conversations" && request.method === "GET") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const peerIds = [...new Set(
      db.messages
        .filter(message => (message.fromId === user.id || message.toId === user.id) && !isMessageDeletedFor(message, user.id))
        .map(message => (message.fromId === user.id ? message.toId : message.fromId))
    )];
    const conversations = peerIds.map(peerId => {
      const peer = peerId === "admin"
        ? ADMIN_PEER
        : (() => {
            const found = db.users.find(item => item.id === peerId && item.status === "approved" && !item.blocked);
            return found ? publicUser(found) : null;
          })();
      if (!peer) return null;
      const messages = getVisibleConversationMessages(user.id, peerId);
      const unreadCount = messages.filter(message => message.toId === user.id && message.read === false).length;
      return { peer, messages, unreadCount };
    }).filter(Boolean).sort((a, b) => {
      if (a.peer.isAdmin !== b.peer.isAdmin) return a.peer.isAdmin ? -1 : 1;
      return (b.messages.at(-1)?.createdAt || 0) - (a.messages.at(-1)?.createdAt || 0);
    });
    return sendJson(response, 200, { conversations, unreadMessages: getUnreadMessageCount(user.id) });
  }
  const deleteConvMatch = url.match(/^\/api\/messages\/conversations\/([^/]+)$/);
  if (deleteConvMatch && request.method === "DELETE") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const peerId = decodeURIComponent(deleteConvMatch[1]).trim();
    if (!peerId) return sendJson(response, 400, { error: "Geçersiz sohbet." });
    const { permanentlyDeletedCount } = await deleteConversationForUser(user.id, peerId);
    return sendJson(response, 200, {
      ok: true,
      permanentlyDeleted: permanentlyDeletedCount > 0,
      unreadMessages: getUnreadMessageCount(user.id)
    });
  }
  if (url === "/api/messages/read" && request.method === "POST") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const body = await readJson(request);
    const peerId = String(body.peerId || "").trim();
    let updated = false;
    db.messages.forEach(message => {
      if (message.toId === user.id && message.fromId === peerId && message.read === false && !isMessageDeletedFor(message, user.id)) {
        message.read = true;
        updated = true;
      }
    });
    db.notifications.forEach(notif => {
      if (notif.userId === user.id && notif.type === "message" && notif.actorId === peerId && notif.read === false) {
        notif.read = true;
        updated = true;
      }
    });
    if (updated) await saveDb();
    return sendJson(response, 200, {
      unreadMessages: getUnreadMessageCount(user.id),
      unreadNotifications: getUnreadNotificationCount(user.id)
    });
  }
  if (url === "/api/messages" && request.method === "POST") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const body = await readJson(request);
    const targetUsername = String(body.username || "").trim().toLowerCase();
    const peer = (body.peerId === "admin" || targetUsername === "pixel stock")
      ? ADMIN_PEER
      : db.users.find(item => item.username.toLowerCase() === targetUsername && item.status === "approved" && !item.blocked);
    const text = String(body.text || "").trim();
    if (!peer || peer.id === user.id) return sendJson(response, 404, { error: "Kullanıcı bulunamadı." });
    if (!text) return sendJson(response, 400, { error: "Mesaj boş olamaz." });
    db.messages.push({ id: id("message"), fromId: user.id, toId: peer.id, text: text.slice(0, 2000), read: false, createdAt: Date.now() });
    if (peer.id !== "admin") {
      createNotification({
        userId: peer.id,
        type: "message",
        actorId: user.id,
        preview: text.slice(0, 120)
      });
    }
    await saveDb();
    return sendJson(response, 201, { sent: true });
  }
  if (url === "/api/users/search" && request.method === "GET") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const queryIndex = request.url.indexOf("?");
    const search = queryIndex >= 0 ? new URLSearchParams(request.url.slice(queryIndex)) : null;
    const rawTerm = String(search?.get("q") || "").trim().replace(/^@/, "");
    const term = rawTerm.toLocaleLowerCase("tr");
    if (!term) return sendJson(response, 200, { users: [] });
    const users = db.users
      .filter(item =>
        item.id !== user.id &&
        item.status === "approved" &&
        !item.blocked &&
        `${item.name || ""} ${item.username || ""}`.toLocaleLowerCase("tr").includes(term)
      )
      .slice(0, 15)
      .map(item => publicUser(item));
    return sendJson(response, 200, { users });
  }
  const profileMatch = url.match(/^\/api\/users\/([^/]+)$/);
  if (profileMatch && request.method === "GET") {
    const username = decodeURIComponent(profileMatch[1]).toLowerCase();
    const user = db.users.find(item => item.username.toLowerCase() === username && item.status === "approved" && (!item.blocked || isAdmin(request)));
    if (!user) return sendJson(response, 404, { error: "Kullanıcı bulunamadı." });
    const viewer = getUser(request);
    const isOwner = viewer?.id === user.id;
    const uploaded = db.photos.filter(photo =>
      photo.ownerId === user.id &&
      photo.status === "approved" &&
      (isOwner || photo.profileVisible !== false)
    ).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(photo => ({
      ...publicPhoto(photo),
      liked: Boolean(viewer && photo.likes.includes(viewer.id)),
      saved: Boolean(viewer && photo.savedBy.includes(viewer.id))
    }));
    const saved = user.savedPublic || isOwner
      ? db.photos.filter(photo => photo.status === "approved" && Array.isArray(photo.savedBy) && photo.savedBy.includes(user.id))
          .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100)
          .map(photo => ({
            ...publicPhoto(photo),
            liked: Boolean(viewer && photo.likes.includes(viewer.id)),
            saved: Boolean(viewer && photo.savedBy.includes(viewer.id))
          }))
      : [];
    const allUploads = isOwner
      ? db.photos
          .filter(photo => photo.ownerId === user.id)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 100)
          .map(photo => ({
            ...publicPhoto(photo),
            adminRemoved: Boolean(photo.adminRemoved),
            liked: Boolean(viewer && photo.likes.includes(viewer.id)),
            saved: Boolean(viewer && photo.savedBy.includes(viewer.id))
          }))
      : [];
    const following = Boolean(viewer && Array.isArray(user.followers) && user.followers.includes(viewer.id));
    const usersById = new Map(db.users.map(item => [item.id, item]));
    const followingUsers = (Array.isArray(user.following) ? user.following : [])
      .map(targetId => usersById.get(targetId))
      .filter(item => item && item.status === "approved" && !item.blocked)
      .map(publicFollowUser);
    const followerUsers = (Array.isArray(user.followers) ? user.followers : [])
      .map(followerId => usersById.get(followerId))
      .filter(item => item && item.status === "approved" && !item.blocked)
      .map(publicFollowUser);
    const profileUser = {
      ...publicUser(user, isOwner),
      followerCount: followerUsers.length,
      followingCount: followingUsers.length
    };
    return sendJson(response, 200, {
      user: profileUser,
      uploaded,
      saved,
      allUploads,
      isOwner,
      following,
      followingUsers,
      followerUsers
    });
  }
  const userAvatarMatch = url.match(/^\/api\/users\/([^/]+)\/avatar$/);
  if (userAvatarMatch && request.method === "GET") {
    const userId = decodeURIComponent(userAvatarMatch[1]);
    const target = db.users.find(item => item.id === userId);
    if (!target || !target.avatar) return sendJson(response, 404, { error: "Avatar bulunamadı." });
    const requester = getUser(request);
    const allowed = isAdmin(request) || requester?.id === target.id || (target.status === "approved" && !target.blocked);
    if (!allowed) return sendJson(response, 403, { error: "Erişim yetkiniz yok." });
    if (isRemoteImageUrl(target.avatar)) {
      response.writeHead(302, { Location: target.avatar, "Cache-Control": "public, max-age=3600" });
      response.end();
      return;
    }
    const entry = getCachedMedia(`avatar:${target.id}`, target.avatar);
    if (!entry) return sendJson(response, 404, { error: "Avatar verisi bulunamadı." });
    sendCachedMedia(request, response, entry, "public, max-age=86400");
    return;
  }
  const photoSingle = url.match(/^\/api\/photos\/([^/]+)$/);
  if (photoSingle && request.method === "GET") {
    const viewer = getActor(request);
    const photo = db.photos.find(item => item.id === decodeURIComponent(photoSingle[1]));
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    if (photo.status !== "approved" && !(viewer && (viewer.isAdminActor || viewer.id === photo.ownerId))) {
      return sendJson(response, 404, { error: "Görsel bulunamadı." });
    }
    return sendJson(response, 200, {
      ...publicPhoto(photo),
      liked: Boolean(viewer && Array.isArray(photo.likes) && photo.likes.includes(viewer.id)),
      saved: Boolean(viewer && Array.isArray(photo.savedBy) && photo.savedBy.includes(viewer.id))
    });
  }
  const photoImage = url.match(/^\/api\/photos\/([^/]+)\/image$/);
  if (photoImage && request.method === "GET") {
    const photo = db.photos.find(item => item.id === decodeURIComponent(photoImage[1]));
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    if (photo.status !== "approved") {
      const actor = getActor(request);
      if (!actor || (!actor.isAdminActor && actor.id !== photo.ownerId)) {
        return sendJson(response, 403, { error: "Bu görsele erişim yetkiniz yok." });
      }
    }
    const queryIndex = request.url.indexOf("?");
    const search = queryIndex >= 0 ? new URLSearchParams(request.url.slice(queryIndex)) : null;
    const size = search?.get("size") === "full" ? "full" : "thumb";
    const mediaSource = photo.image;
    if (isRemoteImageUrl(mediaSource)) {
      const redirectUrl = size === "thumb" && isCloudinaryUrl(mediaSource)
        ? buildCloudinaryThumbUrl(mediaSource)
        : mediaSource;
      response.writeHead(302, { Location: redirectUrl, "Cache-Control": "public, max-age=3600" });
      response.end();
      return;
    }
    const cacheKey = `photo:${photo.id}:full`;
    const entry = getCachedMedia(cacheKey, mediaSource);
    if (!entry) return sendJson(response, 404, { error: "Görsel verisi bulunamadı." });
    const cacheControl = photo.status === "approved" ? "public, max-age=86400" : "private, max-age=86400, must-revalidate";
    sendCachedMedia(request, response, entry, cacheControl);
    return;
  }
  if ((url === "/api/photos" || url === "/api/upload") && request.method === "POST") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    if (!isCloudinaryConfigured()) {
      return sendJson(response, 500, { error: "Cloudinary ortam değişkenleri (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) tanımlı değil." });
    }
    const contentType = String(request.headers["content-type"] || "").toLowerCase();
    const photoId = id("photo");
    let imageUrl = "";
    let title = "";
    let category = "Doğa";
    let description = "";

    if (contentType.includes("multipart/form-data")) {
      try {
        await runMulter(photoUploadMiddleware, request, response);
      } catch (err) {
        return sendJson(response, 400, { error: err.message || "Görsel yüklenemedi." });
      }
      const imageFile = request.file;
      imageUrl = imageFile?.secure_url || imageFile?.path || "";
      if (!imageUrl) {
        return sendJson(response, 400, { error: "Geçerli bir görsel seçin (PNG, JPG, WEBP veya GIF)." });
      }
      const body = request.body || {};
      title = String(body.title || "").trim().slice(0, 100) || "Adsız Görsel";
      category = isValidCategory(body.category) ? body.category.trim() : "Doğa";
      description = String(body.description || "").slice(0, 500);
    } else {
      const body = await readJson(request);
      if (!isSafeImageDataUrl(body.image, 11 * 1024 * 1024)) {
        return sendJson(response, 400, { error: "Geçerli bir görsel seçin (PNG, JPG, WEBP veya GIF)." });
      }
      try {
        imageUrl = await uploadDataUrlToCloudinary(body.image, {
          folder: "pixel-stock",
          publicId: photoId
        });
      } catch (err) {
        console.error("Cloudinary görsel yükleme hatası:", err);
        return sendJson(response, 502, { error: "Görsel Cloudinary'ye yüklenemedi." });
      }
      title = String(body.title || "").trim().slice(0, 100) || "Adsız Görsel";
      category = isValidCategory(body.category) ? body.category.trim() : "Doğa";
      description = String(body.description || "").slice(0, 500);
    }

    const imageKey = canonicalPhotoKey(imageUrl);
    if (imageKey && db.photos.some(item => canonicalPhotoKey(item.image) === imageKey)) {
      return sendJson(response, 409, { error: "Bu görsel zaten yüklenmiş." });
    }

    const autoApproved = isAutoApproveEnabled();
    const newPhoto = {
      id: photoId,
      title,
      category,
      description,
      image: imageUrl,
      height: 620,
      status: autoApproved ? "approved" : "pending",
      ownerId: user.id,
      createdAt: Date.now(),
      likes: [],
      savedBy: [],
      comments: [],
      reports: [],
      profileVisible: true
    };
    if (autoApproved) {
      getUsersFollowing(newPhoto.ownerId).forEach(recipient => {
        createNotification({
          userId: recipient.id,
          type: "new_photo",
          actorId: newPhoto.ownerId,
          photoId: newPhoto.id,
          photoTitle: newPhoto.title
        });
      });
      newPhoto.followersNotified = true;
    }
    db.photos.push(newPhoto);
    await saveDb();
    return sendJson(response, 201, {
      message: autoApproved ? "Görsel otomatik olarak onaylandı ve yayınlandı." : "Görsel admin onayına gönderildi.",
      approved: autoApproved,
      photo: publicPhoto(newPhoto)
    });
  }
  const photoLike = url.match(/^\/api\/photos\/([^/]+)\/like$/);
  if (photoLike && request.method === "POST") {
    const actor = getActor(request);
    if (!actor) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const photo = findInteractivePhoto(photoLike[1], actor);
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    const likes = Array.isArray(photo.likes) ? photo.likes : [];
    const alreadyLiked = likes.includes(actor.id);
    photo.likes = alreadyLiked ? likes.filter(itemId => itemId !== actor.id) : [...likes, actor.id];
    if (!alreadyLiked && photo.ownerId && photo.ownerId !== actor.id) {
      db.notifications = db.notifications.filter(item => !(item.userId === photo.ownerId && item.type === "like" && item.actorId === actor.id && item.photoId === photo.id));
      createNotification({
        userId: photo.ownerId,
        type: "like",
        actorId: actor.id,
        photoId: photo.id,
        photoTitle: photo.title
      });
    }
    await saveDb();
    return sendJson(response, 200, { liked: photo.likes.includes(actor.id), likeCount: photo.likes.length });
  }
  const photoSave = url.match(/^\/api\/photos\/([^/]+)\/save$/);
  if (photoSave && request.method === "POST") {
    const actor = getActor(request);
    if (!actor) return sendJson(response, 401, { error: "Giriş yapmanız gerekiyor." });
    const photo = findInteractivePhoto(photoSave[1], actor);
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    const savedBy = Array.isArray(photo.savedBy) ? photo.savedBy : [];
    photo.savedBy = savedBy.includes(actor.id) ? savedBy.filter(itemId => itemId !== actor.id) : [...savedBy, actor.id];
    await saveDb();
    return sendJson(response, 200, { saved: photo.savedBy.includes(actor.id) });
  }
  const photoComment = url.match(/^\/api\/photos\/([^/]+)\/comments$/);
  if (photoComment && request.method === "POST") {
    const actor = getActor(request);
    if (!actor) return sendJson(response, 401, { error: "Yorum yapmak için giriş yapın." });
    const photo = findInteractivePhoto(photoComment[1], actor);
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    const body = await readJson(request);
    const text = String(body.text || "").trim();
    if (!text) return sendJson(response, 400, { error: "Yorum boş olamaz." });
    if (!Array.isArray(photo.comments)) photo.comments = [];
    const requestedParentId = typeof body.parentId === "string" ? body.parentId.trim() : "";
    let parentComment = null;
    if (requestedParentId) {
      parentComment = photo.comments.find(item => item.id === requestedParentId && item.status === "approved");
      if (!parentComment) return sendJson(response, 404, { error: "Yanıtlanacak yorum bulunamadı." });
      if (parentComment.parentId) return sendJson(response, 400, { error: "Yanıtlara tekrar yanıt verilemez." });
    }
    const commentStatus = (actor.isAdminActor || isAutoApproveEnabled()) ? "approved" : "pending";
    const newComment = { id: id("comment"), parentId: parentComment ? parentComment.id : "", userId: actor.id, name: actor.name, username: actor.username, text: text.slice(0, 500), status: commentStatus, reports: [], createdAt: Date.now() };
    photo.comments.push(newComment);
    if (commentStatus === "approved") {
      if (photo.ownerId && photo.ownerId !== actor.id) {
        createNotification({
          userId: photo.ownerId,
          type: "photo_comment",
          actorId: actor.id,
          photoId: photo.id,
          photoTitle: photo.title,
          commentId: newComment.id,
          preview: newComment.text.slice(0, 120)
        });
      }
      if (parentComment && parentComment.userId && parentComment.userId !== actor.id && parentComment.userId !== photo.ownerId) {
        createNotification({
          userId: parentComment.userId,
          type: "comment_reply",
          actorId: actor.id,
          photoId: photo.id,
          photoTitle: photo.title,
          commentId: newComment.id,
          preview: newComment.text.slice(0, 120)
        });
      }
      if (!actor.isAdminActor) {
        getUsersFollowing(actor.id).forEach(recipient => {
          if (recipient.id === photo.ownerId || (parentComment && recipient.id === parentComment.userId)) return;
          createNotification({
            userId: recipient.id,
            type: "comment",
            actorId: actor.id,
            photoId: photo.id,
            photoTitle: photo.title,
            commentId: newComment.id,
            preview: newComment.text.slice(0, 120)
          });
        });
      }
      newComment.notified = true;
    }
    await saveDb();
    return sendJson(response, 201, {
      comments: photo.comments.filter(comment => comment.status === "approved").map(comment => publicComment(comment)),
      pending: commentStatus === "pending"
    });
  }
  const commentReport = url.match(/^\/api\/photos\/([^/]+)\/comments\/([^/]+)\/report$/);
  if (commentReport && request.method === "POST") {
    const actor = getActor(request);
    if (!actor) return sendJson(response, 401, { error: "Şikayet etmek için giriş yapın." });
    const photo = findInteractivePhoto(decodeURIComponent(commentReport[1]), actor);
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    const commentId = decodeURIComponent(commentReport[2]);
    const comment = (photo.comments || []).find(item => item.id === commentId && item.status === "approved");
    if (!comment) return sendJson(response, 404, { error: "Yorum bulunamadı." });
    const body = await readJson(request);
    if (!Array.isArray(comment.reports)) comment.reports = [];
    comment.reports.push({
      id: id("comment-report"),
      userId: actor.id,
      reporterName: actor.name || actor.username || "Kullanıcı",
      reporterUsername: actor.username || "",
      reason: String(body.reason || "Belirtilmedi").slice(0, 300),
      createdAt: Date.now()
    });
    await saveDb();
    return sendJson(response, 201, { reported: true });
  }
  const photoReport = url.match(/^\/api\/photos\/([^/]+)\/report$/);
  if (photoReport && request.method === "POST") {
    const actor = getActor(request);
    if (!actor) return sendJson(response, 401, { error: "Şikayet etmek için giriş yapın." });
    const photo = findInteractivePhoto(photoReport[1], actor);
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    const body = await readJson(request);
    if (!Array.isArray(photo.reports)) photo.reports = [];
    photo.reports.push({ id: id("report"), userId: actor.id, reason: String(body.reason || "Belirtilmedi").slice(0, 300), createdAt: Date.now() });
    await saveDb();
    return sendJson(response, 201, { reported: true });
  }
  const profileReport = url.match(/^\/api\/users\/([^/]+)\/report$/);
  if (profileReport && request.method === "POST") {
    const reporter = getUser(request);
    if (!reporter) return sendJson(response, 401, { error: "Şikayet etmek için giriş yapın." });
    const targetParam = decodeURIComponent(profileReport[1]);
    const target = db.users.find(user => (user.id === targetParam || user.username.toLowerCase() === targetParam.toLowerCase()) && user.status === "approved");
    if (!target || target.id === reporter.id) return sendJson(response, 404, { error: "Profil bulunamadı." });
    const body = await readJson(request);
    db.profileReports.push({ id:id("profile-report"), userId:target.id, reporterId:reporter.id, reason:String(body.reason || "Belirtilmedi").slice(0,300), status:"pending", createdAt:Date.now() });
    await saveDb();
    return sendJson(response, 201, { reported:true });
  }
  const photoUpdate = url.match(/^\/api\/photos\/([^/]+)$/);
  if (photoUpdate && request.method === "PUT") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    const photo = db.photos.find(item => item.id === decodeURIComponent(photoUpdate[1]));
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    if (photo.ownerId !== user.id) return sendJson(response, 403, { error: "Bu görseli düzenleme yetkiniz yok." });
    const body = await readJson(request);
    const title = String(body.title || "").trim().slice(0, 100);
    if (!title) return sendJson(response, 400, { error: "Başlık boş olamaz." });
    const category = String(body.category || "").trim();
    if (!isValidCategory(category)) return sendJson(response, 400, { error: "Geçersiz kategori seçimi." });
    const description = String(body.description ?? "").trim().slice(0, 500);
    photo.title = title;
    photo.category = category;
    photo.description = description;
    await saveDb();
    return sendJson(response, 200, {
      photo: {
        ...publicPhoto(photo),
        adminRemoved: Boolean(photo.adminRemoved),
        liked: Array.isArray(photo.likes) && photo.likes.includes(user.id),
        saved: Array.isArray(photo.savedBy) && photo.savedBy.includes(user.id)
      }
    });
  }
  const photoVisibility = url.match(/^\/api\/photos\/([^/]+)\/visibility$/);
  if (photoVisibility && request.method === "PUT") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    const photo = db.photos.find(item => item.id === photoVisibility[1]);
    if (!photo || photo.ownerId !== user.id) return sendJson(response, 403, { error: "Bu işlem için yetkiniz yok." });
    const body = await readJson(request);
    photo.profileVisible = body.visible !== false;
    await saveDb();
    return sendJson(response, 200, { visible: photo.profileVisible });
  }
  const photoPublish = url.match(/^\/api\/photos\/([^/]+)\/publish$/);
  if (photoPublish && request.method === "PUT") {
    const user = getUser(request);
    if (!user) return sendJson(response, 401, { error: "Oturum açmanız gerekiyor." });
    const photo = db.photos.find(item => item.id === photoPublish[1]);
    if (!photo || photo.ownerId !== user.id) return sendJson(response, 403, { error: "Bu işlem için yetkiniz yok." });
    if (photo.status === "pending" || photo.status === "rejected" || photo.adminRemoved) {
      return sendJson(response, 403, { error: "Bu görselin yayın durumu yalnızca admin tarafından değiştirilebilir." });
    }
    const body = await readJson(request);
    photo.status = body.published ? "approved" : "removed";
    await saveDb();
    return sendJson(response, 200, { status: photo.status, published: photo.status === "approved" });
  }
  if (url === "/api/admin/logout" && request.method === "POST") {
    const token = getCookie(request, "pixel_admin");
    if (token) {
      adminSessions.delete(token);
      await saveSessions();
    }
    clearCookie(response, "pixel_admin");
    return sendJson(response, 200, { ok: true });
  }
  if (url === "/api/admin/data" && request.method === "GET") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const viewer = getActor(request);
    const usersById = new Map(db.users.map(user => [user.id, user]));
    const users = db.users.map(user => adminUserSummary(user));
    const photos = db.photos.map(photo => ({
      ...publicPhoto(photo, usersById),
      adminRemoved: Boolean(photo.adminRemoved),
      liked: Boolean(viewer && Array.isArray(photo.likes) && photo.likes.includes(viewer.id)),
      saved: Boolean(viewer && Array.isArray(photo.savedBy) && photo.savedBy.includes(viewer.id))
    }));
    const comments = db.photos.flatMap(photo => (photo.comments || []).map(comment => {
      const isAdminComment = comment.userId === "admin";
      const author = isAdminComment ? null : usersById.get(comment.userId);
      const reports = Array.isArray(comment.reports)
        ? comment.reports.map(report => {
            const reporter = report.userId === "admin" ? ADMIN_PEER : usersById.get(report.userId);
            return {
              ...report,
              reporterName: reporter?.name || report.reporterName || "Kullanıcı",
              reporterUsername: reporter?.username || report.reporterUsername || ""
            };
          })
        : [];
      return {
        ...comment,
        parentId: typeof comment.parentId === "string" ? comment.parentId : "",
        name: isAdminComment ? "Pixel Stock" : (author?.name || comment.name || comment.username || ""),
        username: isAdminComment ? "Pixel Stock" : (author?.username || comment.username || ""),
        status: comment.status || "approved",
        reports,
        photoId: photo.id,
        photoTitle: photo.title
      };
    })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const photoReports = [];
    db.photos.forEach(photo => {
      if (!Array.isArray(photo.reports) || !photo.reports.length) return;
      const owner = usersById.get(photo.ownerId);
      const image = getPhotoThumbUrl(photo);
      photo.reports.forEach(report => {
        photoReports.push({ ...report, photoId:photo.id, photoTitle:photo.title, image, ownerName:owner ? owner.name : "Sistem" });
      });
    });
    const profileReports = db.profileReports.map(report => {
      const profile = usersById.get(report.userId);
      return { ...report, profileName: profile ? profile.name : "Silinmiş kullanıcı", profileUsername: profile ? profile.username : "" };
    });
    const adminConversations = getAdminConversations(usersById);
    const unreadAdminMessages = getUnreadMessageCount("admin");
    return sendJson(response, 200, {
      adminAccount: ADMIN_PEER,
      autoApprove: isAutoApproveEnabled(),
      users,
      photos,
      comments,
      photoReports,
      profileReports,
      adminConversations,
      unreadAdminMessages
    });
  }
  if (url === "/api/admin/messages/conversations" && request.method === "GET") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    return sendJson(response, 200, {
      adminAccount: ADMIN_PEER,
      conversations: getAdminConversations(),
      unreadAdminMessages: getUnreadMessageCount("admin")
    });
  }
  const deleteAdminConvMatch = url.match(/^\/api\/admin\/messages\/conversations\/([^/]+)$/);
  if (deleteAdminConvMatch && request.method === "DELETE") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const userId = decodeURIComponent(deleteAdminConvMatch[1]).trim();
    if (!userId) return sendJson(response, 400, { error: "Geçersiz sohbet." });
    const { permanentlyDeletedCount } = await deleteConversationForUser("admin", userId);
    return sendJson(response, 200, {
      ok: true,
      permanentlyDeleted: permanentlyDeletedCount > 0,
      unreadAdminMessages: getUnreadMessageCount("admin")
    });
  }
  if (url === "/api/admin/messages/read" && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const body = await readJson(request);
    const userId = String(body.userId || "").trim();
    let updated = false;
    db.messages.forEach(message => {
      if (message.fromId === userId && message.toId === "admin" && message.read === false && !isMessageDeletedFor(message, "admin")) {
        message.read = true;
        updated = true;
      }
    });
    if (updated) await saveDb();
    return sendJson(response, 200, { unreadAdminMessages: getUnreadMessageCount("admin") });
  }
  if (url === "/api/admin/messages" && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const body = await readJson(request);
    const userId = String(body.userId || "").trim();
    const text = String(body.text || "").trim();
    const target = db.users.find(item => item.id === userId);
    if (!target) return sendJson(response, 404, { error: "Kullanıcı bulunamadı." });
    if (!text) return sendJson(response, 400, { error: "Mesaj boş olamaz." });
    db.messages.push({
      id: id("message"),
      fromId: "admin",
      toId: target.id,
      text: text.slice(0, 2000),
      read: false,
      createdAt: Date.now()
    });
    createNotification({
      userId: target.id,
      type: "message",
      actorId: "admin",
      preview: text.slice(0, 120)
    });
    await saveDb();
    return sendJson(response, 201, { sent: true });
  }
  const userAction = url.match(/^\/api\/admin\/users\/([^/]+)\/(approve|reject)$/);
  if (userAction && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const user = db.users.find(item => item.id === userAction[1]);
    if (!user) return sendJson(response, 404, { error: "Kullanıcı bulunamadı." });
    user.status = userAction[2] === "approve" ? "approved" : "rejected";
    if (user.status === "approved") ensureWelcomeMessage(user.id);
    await saveDb();
    return sendJson(response, 200, { ok: true });
  }
  const userBan = url.match(/^\/api\/admin\/users\/([^/]+)\/(block|unblock)$/);
  if (userBan && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const user = db.users.find(item => item.id === userBan[1]);
    if (!user) return sendJson(response, 404, { error: "Kullanıcı bulunamadı." });
    user.blocked = userBan[2] === "block";
    if (user.blocked) await revokeUserSessions(user.id);
    await saveDb();
    return sendJson(response, 200, { blocked:user.blocked });
  }
  const photoCategoryUpdate = url.match(/^\/api\/admin\/photos\/([^/]+)\/category$/);
  if (photoCategoryUpdate && request.method === "PUT") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const photo = db.photos.find(item => item.id === decodeURIComponent(photoCategoryUpdate[1]));
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    const body = await readJson(request);
    const category = String(body.category || "").trim();
    if (!isValidCategory(category)) return sendJson(response, 400, { error: "Geçersiz kategori seçimi." });
    photo.category = category;
    await saveDb();
    return sendJson(response, 200, {
      ok: true,
      category: photo.category,
      photo: {
        ...publicPhoto(photo),
        adminRemoved: Boolean(photo.adminRemoved)
      }
    });
  }
  const photoAction = url.match(/^\/api\/admin\/photos\/([^/]+)\/(approve|reject|restore)$/);
  if (photoAction && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const photo = db.photos.find(item => item.id === photoAction[1]);
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    if (photoAction[2] === "reject") photo.status = "rejected";
    else {
      photo.status = "approved";
      photo.adminRemoved = false;
      if (photoAction[2] === "approve" && !photo.followersNotified) {
        getUsersFollowing(photo.ownerId).forEach(recipient => {
          createNotification({
            userId: recipient.id,
            type: "new_photo",
            actorId: photo.ownerId,
            photoId: photo.id,
            photoTitle: photo.title
          });
        });
        photo.followersNotified = true;
      }
    }
    await saveDb();
    return sendJson(response, 200, { ok: true, status: photo.status });
  }
  const photoRemove = url.match(/^\/api\/admin\/photos\/([^/]+)\/remove$/);
  if (photoRemove && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const photo = db.photos.find(item => item.id === photoRemove[1]);
    if (!photo) return sendJson(response, 404, { error: "Görsel bulunamadı." });
    photo.status = "removed";
    photo.adminRemoved = true;
    photo.reports = [];
    await saveDb();
    return sendJson(response, 200, { ok: true });
  }
  const commentAction = url.match(/^\/api\/admin\/comments\/([^/]+)\/(approve|reject|remove|resolve-reports)$/);
  if (commentAction && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const targetCommentId = decodeURIComponent(commentAction[1]);
    const action = commentAction[2];
    let found = null;
    db.photos.forEach(photo => {
      const comment = (photo.comments || []).find(item => item.id === targetCommentId);
      if (comment) found = { photo, comment };
    });
    if (!found) return sendJson(response, 404, { error: "Yorum bulunamadı." });
    if (action === "reject" || action === "remove") {
      found.photo.comments = found.photo.comments.filter(comment => comment.id !== found.comment.id && comment.parentId !== found.comment.id);
    } else if (action === "resolve-reports") {
      found.comment.reports = [];
    } else {
      found.comment.status = "approved";
      if (!found.comment.notified) {
        const preview = String(found.comment.text || "").slice(0, 120);
        const ownerId = found.photo.ownerId;
        const parentComment = found.comment.parentId
          ? (found.photo.comments || []).find(item => item.id === found.comment.parentId)
          : null;
        if (ownerId && ownerId !== found.comment.userId) {
          createNotification({
            userId: ownerId,
            type: "photo_comment",
            actorId: found.comment.userId,
            photoId: found.photo.id,
            photoTitle: found.photo.title,
            commentId: found.comment.id,
            preview
          });
        }
        if (parentComment && parentComment.userId && parentComment.userId !== found.comment.userId && parentComment.userId !== ownerId) {
          createNotification({
            userId: parentComment.userId,
            type: "comment_reply",
            actorId: found.comment.userId,
            photoId: found.photo.id,
            photoTitle: found.photo.title,
            commentId: found.comment.id,
            preview
          });
        }
        getUsersFollowing(found.comment.userId).forEach(recipient => {
          if (recipient.id === ownerId || (parentComment && recipient.id === parentComment.userId)) return;
          createNotification({
            userId: recipient.id,
            type: "comment",
            actorId: found.comment.userId,
            photoId: found.photo.id,
            photoTitle: found.photo.title,
            commentId: found.comment.id,
            preview
          });
        });
        found.comment.notified = true;
      }
    }
    await saveDb();
    return sendJson(response, 200, { ok: true });
  }
  const photoReportAction = url.match(/^\/api\/admin\/photo-reports\/([^/]+)\/(resolve|remove)$/);
  if (photoReportAction && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const photo = db.photos.find(item => item.id === photoReportAction[1]);
    if (!photo) return sendJson(response, 404, { error: "Fotoğraf bulunamadı." });
    if (photoReportAction[2] === "remove") {
      photo.status = "removed";
      photo.adminRemoved = true;
      photo.reports = [];
    }
    else photo.reports = [];
    await saveDb();
    return sendJson(response, 200, { ok:true });
  }
  const profileReportAction = url.match(/^\/api\/admin\/profile-reports\/([^/]+)\/(resolve|block)$/);
  if (profileReportAction && request.method === "POST") {
    if (!isAdmin(request)) return sendJson(response, 401, { error: "Admin oturumu gerekli." });
    const report = db.profileReports.find(item => item.id === profileReportAction[1]);
    if (!report) return sendJson(response, 404, { error: "Şikayet bulunamadı." });
    if (profileReportAction[2] === "block") {
      const user = db.users.find(item => item.id === report.userId);
      if (user) {
        user.blocked = true;
        await revokeUserSessions(user.id);
      }
    }
    db.profileReports = db.profileReports.filter(item => item.id !== report.id);
    await saveDb();
    return sendJson(response, 200, { ok:true });
  }
  return sendJson(response, 404, { error: "API uç noktası bulunamadı." });
}

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif"
};
const publicPages = new Set(["index.html", "admin.html", "profile.html", "account.html", "upload.html", "messages.html"]);

const server = http.createServer(async (request, response) => {
  try {
    const rawPath = decodeURIComponent(request.url.split("?")[0]);
    const url = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;
    if (url.startsWith("/api/")) return await handleApi(request, response, url);
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405);
      response.end("405 - Yöntem desteklenmiyor");
      return;
    }
    const relativePath = (url === "/" ? "index.html" : url.replace(/^\/+/, "")).replace(/\\/g, "/");
    const isAllowedPage = publicPages.has(relativePath);
    const isAsset = relativePath.startsWith("assets/") && !relativePath.includes("/.");
    if (!isAllowedPage && !isAsset) {
      response.writeHead(404);
      response.end("404 - Sayfa bulunamadı");
      return;
    }
    const filePath = path.resolve(publicDir, relativePath);
    if (!filePath.startsWith(`${publicDir}${path.sep}`)) {
      response.writeHead(403);
      response.end("403 - Erişim reddedildi");
      return;
    }
    fs.readFile(filePath, (error, content) => {
      if (error) { response.writeHead(error.code === "ENOENT" ? 404 : 500); response.end(error.code === "ENOENT" ? "404 - Sayfa bulunamadı" : "500 - Sunucu hatası"); return; }
      // Always revalidate (ETag) so edited JS/CSS is never served stale from browser cache.
      const etag = `"${crypto.createHash("sha1").update(content).digest("hex")}"`;
      const isUploadedFile = relativePath.startsWith("assets/uploads/");
      const headers = {
        "Content-Type": contentTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
        "Cache-Control": isUploadedFile ? "public, max-age=86400" : "no-cache",
        "ETag": etag,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "same-origin"
      };
      if (request.headers["if-none-match"] === etag) {
        response.writeHead(304, headers);
        response.end();
        return;
      }
      response.writeHead(200, headers);
      response.end(request.method === "HEAD" ? undefined : content);
    });
  } catch (error) {
    sendJson(response, 400, { error: error.message || "İstek işlenemedi." });
  }
});

async function startServer() {
  try {
    await initStorage();
    server.listen(port, "0.0.0.0", () => {
      console.log(`Pixel Stock çalışıyor: http://0.0.0.0:${port}`);
    });
  } catch (error) {
    console.error("Sunucu başlatılamadı (veritabanı hatası):", error);
    process.exit(1);
  }
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} alındı, bekleyen kayıtlar tamamlanıyor...`);
  try {
    await Promise.all([dbSavePromise, sessionsSavePromise]);
  } catch {}
  server.close(() => {
    if (pgPool) {
      pgPool.end().catch(() => {}).finally(() => process.exit(0));
    } else {
      process.exit(0);
    }
  });
}

process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("SIGINT", () => { void shutdown("SIGINT"); });

startServer();