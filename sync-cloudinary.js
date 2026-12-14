const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const cloudinary = require("cloudinary").v2;

const dataFile = path.join(__dirname, "data.json");
const envFile = path.join(__dirname, ".env");

function loadDotEnvIfPresent() {
  if (!fs.existsSync(envFile)) return;
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnvIfPresent();

if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
  console.error("Hata: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY ve CLOUDINARY_API_SECRET ortam değişkenleri tanımlı olmalıdır (ortam değişkeni veya .env dosyası).");
  process.exit(1);
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const CLOUDINARY_TRANSFORM_TOKEN_RE = /^(?:w|h|c|q|f|g|ar|dpr|e|b|r|fl|t|x|y|z|l|u|o|a|bo|co|cs|dn|du|eo|if|pg|so|sp|vc)_[a-z0-9:._-]+$/i;

function isCloudinaryTransformSegment(segment) {
  if (typeof segment !== "string" || !segment) return false;
  const tokens = segment.split(",");
  return tokens.length > 0 && tokens.every(token => CLOUDINARY_TRANSFORM_TOKEN_RE.test(token));
}

function isCloudinaryUrl(value) {
  return typeof value === "string" && /^https?:\/\/res\.cloudinary\.com\//i.test(value.trim());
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
  if (isCloudinaryTransformSegment(firstSegment) || /^s--[A-Za-z0-9_-]+--$/.test(firstSegment)) {
    return trimmed;
  }
  return `${prefix}w_600,c_limit,q_auto,f_auto/${rest}`;
}

function isAvatarResource(resource) {
  const id = String(resource.public_id || "").toLowerCase();
  const url = String(resource.secure_url || "").toLowerCase();
  return (
    id.includes("/avatars/") ||
    id.startsWith("avatars/") ||
    /(?:^|\/)avatar[-_]/.test(id) ||
    url.includes("/avatars/")
  );
}

function isBannerResource(resource) {
  const id = String(resource.public_id || "").toLowerCase();
  const url = String(resource.secure_url || "").toLowerCase();
  return (
    id.includes("/banners/") ||
    id.startsWith("banners/") ||
    /(?:^|\/)banner[-_]/.test(id) ||
    url.includes("/banners/")
  );
}

function isProfileAsset(resource) {
  return isAvatarResource(resource) || isBannerResource(resource);
}

function isThumbnailDuplicate(resource) {
  const id = String(resource.public_id || "").toLowerCase();
  return id.includes("/thumbnails/") || id.startsWith("thumbnails/") || id.includes("-thumb-") || id.endsWith("-thumb");
}

function extractFilenameStem(localPath) {
  if (typeof localPath !== "string") return "";
  const base = path.basename(localPath.split("?")[0]);
  return base.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
}

function needsSync(value) {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return trimmed.startsWith("/assets/uploads/");
}

function localFileExists(value) {
  if (typeof value !== "string" || !value.startsWith("/assets/uploads/")) return false;
  const localFile = path.join(__dirname, value.replace(/^\/+/, ""));
  return fs.existsSync(localFile);
}

async function fetchAllCloudinaryImages() {
  const all = [];
  let nextCursor = undefined;
  do {
    const res = await cloudinary.api.resources({
      type: "upload",
      resource_type: "image",
      max_results: 500,
      next_cursor: nextCursor
    });
    if (Array.isArray(res.resources)) {
      all.push(...res.resources);
    }
    nextCursor = res.next_cursor;
  } while (nextCursor);
  return all;
}

function findMatchingUserResource(candidates, currentVal, user, usedSet) {
  const stem = extractFilenameStem(currentVal);
  const userIdLower = String(user.id || "").toLowerCase();
  const usernameLower = String(user.username || "").toLowerCase();

  // 1. Exact stem match
  if (stem) {
    const byStem = candidates.find(r => {
      if (usedSet && usedSet.has(r.secure_url)) return false;
      const pid = String(r.public_id || "").toLowerCase();
      const basePid = pid.split("/").pop() || "";
      const displayName = String(r.display_name || "").toLowerCase();
      return basePid === stem || pid.includes(stem) || displayName === stem;
    });
    if (byStem) return byStem;
  }

  // 2. User ID or username match (newest first)
  const byUser = candidates
    .filter(r => !usedSet || !usedSet.has(r.secure_url))
    .filter(r => {
      const pid = String(r.public_id || "").toLowerCase();
      const displayName = String(r.display_name || "").toLowerCase();
      return (
        (userIdLower && (pid.includes(userIdLower) || displayName.includes(userIdLower))) ||
        (usernameLower && (pid.includes(usernameLower) || displayName.includes(usernameLower)))
      );
    })
    .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));

  return byUser[0] || null;
}

function checkUrlHead(targetUrl) {
  return new Promise(resolve => {
    const req = https.request(targetUrl, { method: "HEAD", timeout: 10000 }, res => {
      res.resume();
      resolve({
        url: targetUrl,
        status: res.statusCode || 0,
        contentType: res.headers["content-type"] || ""
      });
    });
    req.on("error", err => resolve({ url: targetUrl, status: 0, error: err.message }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ url: targetUrl, status: 0, error: "timeout" });
    });
    req.end();
  });
}

async function main() {
  if (!fs.existsSync(dataFile)) {
    console.error("data.json bulunamadı.");
    process.exit(1);
  }

  const db = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  db.photos = Array.isArray(db.photos) ? db.photos : [];
  db.users = Array.isArray(db.users) ? db.users : [];

  const resources = await fetchAllCloudinaryImages();
  const avatarResources = resources.filter(r => r && r.secure_url && isAvatarResource(r) && !isThumbnailDuplicate(r));
  const bannerResources = resources.filter(r => r && r.secure_url && isBannerResource(r) && !isThumbnailDuplicate(r));
  const stockResources = resources.filter(r => r && r.secure_url && !isProfileAsset(r) && !isThumbnailDuplicate(r));

  console.log(
    `Cloudinary toplam görsel: ${resources.length} | stok: ${stockResources.length} | avatar: ${avatarResources.length} | banner: ${bannerResources.length}`
  );

  const usedStockUrls = new Set();
  for (const photo of db.photos) {
    if (isCloudinaryUrl(photo.image)) {
      usedStockUrls.add(photo.image.trim());
    }
  }

  let matchedById = 0;
  let matchedByOrder = 0;
  let unmatchedPhotos = 0;

  // 1. Pass: match stock photos by exact stem or photo.id
  for (const photo of db.photos) {
    if ("thumbnail" in photo) delete photo.thumbnail;
    if (isCloudinaryUrl(photo.image)) continue;

    const stem = extractFilenameStem(photo.image);
    const photoIdLower = String(photo.id || "").toLowerCase();

    const exact = stockResources.find(r => {
      if (usedStockUrls.has(r.secure_url)) return false;
      const pid = String(r.public_id || "").toLowerCase();
      const basePid = pid.split("/").pop() || "";
      const displayName = String(r.display_name || "").toLowerCase();
      return (
        (stem && (basePid === stem || pid.includes(stem) || displayName === stem)) ||
        (photoIdLower && (pid.includes(photoIdLower) || displayName.includes(photoIdLower)))
      );
    });

    if (exact) {
      photo.image = exact.secure_url;
      usedStockUrls.add(exact.secure_url);
      matchedById += 1;
    }
  }

  // 2. Pass: match remaining legacy/empty photos with unused stock resources (oldest-to-newest)
  const remainingResources = stockResources
    .filter(r => !usedStockUrls.has(r.secure_url))
    .sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));

  const remainingPhotos = db.photos
    .filter(p => needsSync(p.image))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  for (const photo of remainingPhotos) {
    const nextRes = remainingResources.shift();
    if (nextRes) {
      photo.image = nextRes.secure_url;
      usedStockUrls.add(nextRes.secure_url);
      matchedByOrder += 1;
    } else {
      photo.image = localFileExists(photo.image) ? photo.image : "";
      unmatchedPhotos += 1;
    }
  }

  // Deduplicate photos by id or image URL
  const seenIds = new Set();
  const seenImages = new Set();
  db.photos = db.photos.filter(photo => {
    if (!photo || !photo.id || seenIds.has(photo.id)) return false;
    if (photo.image && seenImages.has(photo.image)) return false;
    seenIds.add(photo.id);
    if (photo.image) seenImages.add(photo.image);
    return true;
  });

  // Match user avatars and banners
  let matchedAvatars = 0;
  let matchedBanners = 0;
  const usedAvatarUrls = new Set();
  const usedBannerUrls = new Set();

  for (const user of db.users) {
    // Avatar
    if (needsSync(user.avatar)) {
      const match = findMatchingUserResource(avatarResources, user.avatar, user, usedAvatarUrls);
      if (match) {
        user.avatar = match.secure_url;
        usedAvatarUrls.add(match.secure_url);
        matchedAvatars += 1;
      } else if (!localFileExists(user.avatar)) {
        user.avatar = "";
      }
    } else if (isCloudinaryUrl(user.avatar)) {
      usedAvatarUrls.add(user.avatar);
    }

    // Avatar history
    if (Array.isArray(user.avatarHistory)) {
      const nextHistory = [];
      for (const item of user.avatarHistory) {
        if (isCloudinaryUrl(item)) {
          if (!nextHistory.includes(item)) nextHistory.push(item);
        } else if (needsSync(item)) {
          const match = findMatchingUserResource(avatarResources, item, user, null);
          if (match && !nextHistory.includes(match.secure_url)) {
            nextHistory.push(match.secure_url);
          } else if (localFileExists(item) && !nextHistory.includes(item)) {
            nextHistory.push(item);
          }
        }
      }
      if (user.avatar && !nextHistory.includes(user.avatar)) {
        nextHistory.unshift(user.avatar);
      }
      user.avatarHistory = nextHistory;
    }

    // Banner
    if (needsSync(user.banner)) {
      const match = findMatchingUserResource(bannerResources, user.banner, user, usedBannerUrls);
      if (match) {
        user.banner = match.secure_url;
        usedBannerUrls.add(match.secure_url);
        matchedBanners += 1;
      } else if (!localFileExists(user.banner)) {
        user.banner = "";
      }
    } else if (isCloudinaryUrl(user.banner)) {
      usedBannerUrls.add(user.banner);
    }

    // Banner history
    if (Array.isArray(user.bannerHistory)) {
      const nextHistory = [];
      for (const item of user.bannerHistory) {
        if (isCloudinaryUrl(item)) {
          if (!nextHistory.includes(item)) nextHistory.push(item);
        } else if (needsSync(item)) {
          const match = findMatchingUserResource(bannerResources, item, user, null);
          if (match && !nextHistory.includes(match.secure_url)) {
            nextHistory.push(match.secure_url);
          } else if (localFileExists(item) && !nextHistory.includes(item)) {
            nextHistory.push(item);
          }
        }
      }
      if (user.banner && !nextHistory.includes(user.banner)) {
        nextHistory.unshift(user.banner);
      }
      user.bannerHistory = nextHistory;
    }
  }

  const tempFile = `${dataFile}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(db));
  fs.renameSync(tempFile, dataFile);

  console.log(
    `Eşleştirme tamamlandı -> Fotoğraf (ID/isim: ${matchedById}, sırayla: ${matchedByOrder}, eşleşmeyen: ${unmatchedPhotos}, toplam: ${db.photos.length}) | Avatar: ${matchedAvatars} | Banner: ${matchedBanners}`
  );

  // Verify live accessibility of sample original & thumbnail transformed URLs
  const sampleUrls = db.photos
    .map(p => p.image)
    .filter(isCloudinaryUrl)
    .slice(0, 3);

  if (sampleUrls.length) {
    console.log("Örnek Cloudinary URL ve thumbnail dönüşüm doğrulaması yapılıyor...");
    for (const origUrl of sampleUrls) {
      const thumbUrl = buildCloudinaryThumbUrl(origUrl);
      const [origRes, thumbRes] = await Promise.all([checkUrlHead(origUrl), checkUrlHead(thumbUrl)]);
      console.log(`  Orijinal  [${origRes.status}] (${origRes.contentType || origRes.error || "-"}) ${origUrl}`);
      console.log(`  Thumbnail [${thumbRes.status}] (${thumbRes.contentType || thumbRes.error || "-"}) ${thumbUrl}`);
    }
  }
}

main().catch(err => {
  console.error("Eşleştirme hatası:", err);
  process.exit(1);
});
