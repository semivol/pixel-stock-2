const fs = require("node:fs");
const path = require("node:path");
const cloudinary = require("cloudinary").v2;

const dataFile = path.join(__dirname, "data.json");

if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
  console.error("Hata: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY ve CLOUDINARY_API_SECRET ortam değişkenleri tanımlı olmalıdır.");
  process.exit(1);
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

function isProfileAsset(resource) {
  const id = String(resource.public_id || "").toLowerCase();
  const url = String(resource.secure_url || "").toLowerCase();
  return (
    id.includes("/avatars/") ||
    id.includes("/banners/") ||
    id.startsWith("avatars/") ||
    id.startsWith("banners/") ||
    /(?:^|\/)(?:avatar|banner)[-_]/.test(id) ||
    url.includes("/avatars/") ||
    url.includes("/banners/")
  );
}

function isThumbnailDuplicate(resource) {
  const id = String(resource.public_id || "").toLowerCase();
  return id.includes("/thumbnails/") || id.startsWith("thumbnails/") || id.includes("-thumb-") || id.endsWith("-thumb");
}

function extractFilenameStem(localPath) {
  if (typeof localPath !== "string") return "";
  const base = path.basename(localPath);
  return base.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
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

async function main() {
  if (!fs.existsSync(dataFile)) {
    console.error("data.json bulunamadı.");
    process.exit(1);
  }

  const db = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  db.photos = Array.isArray(db.photos) ? db.photos : [];
  db.users = Array.isArray(db.users) ? db.users : [];

  const resources = await fetchAllCloudinaryImages();
  const stockResources = resources.filter(r => r && r.secure_url && !isProfileAsset(r) && !isThumbnailDuplicate(r));

  console.log(`Cloudinary toplam görsel: ${resources.length}, stok görseli (avatar/banner/thumb hariç): ${stockResources.length}`);

  const usedUrls = new Set();
  for (const photo of db.photos) {
    if (typeof photo.image === "string" && /^https?:\/\/res\.cloudinary\.com\//i.test(photo.image)) {
      usedUrls.add(photo.image);
    }
  }

  let matchedById = 0;
  let matchedByOrder = 0;
  let unmatched = 0;

  // 1. Pass: match by exact stem or photo.id in public_id / display_name
  for (const photo of db.photos) {
    if ("thumbnail" in photo) delete photo.thumbnail;
    if (typeof photo.image === "string" && /^https?:\/\/res\.cloudinary\.com\//i.test(photo.image)) {
      continue;
    }
    const stem = extractFilenameStem(photo.image);
    const photoIdLower = String(photo.id || "").toLowerCase();

    const exact = stockResources.find(r => {
      if (usedUrls.has(r.secure_url)) return false;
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
      usedUrls.add(exact.secure_url);
      matchedById += 1;
    }
  }

  // 2. Pass: match remaining legacy /assets/uploads/ records with remaining unused stock resources (oldest-to-newest order)
  const remainingResources = stockResources
    .filter(r => !usedUrls.has(r.secure_url))
    .sort((a, b) => (Date.parse(a.created_at) || 0) - (Date.parse(b.created_at) || 0));

  const remainingPhotos = db.photos
    .filter(p => typeof p.image === "string" && p.image.startsWith("/assets/uploads/"))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  for (const photo of remainingPhotos) {
    const nextRes = remainingResources.shift();
    if (nextRes) {
      photo.image = nextRes.secure_url;
      usedUrls.add(nextRes.secure_url);
      matchedByOrder += 1;
    } else {
      photo.image = "";
      unmatched += 1;
    }
  }

  // Remove duplicates by id or image URL
  const seenIds = new Set();
  const seenImages = new Set();
  db.photos = db.photos.filter(photo => {
    if (!photo || !photo.id || seenIds.has(photo.id)) return false;
    if (photo.image && seenImages.has(photo.image)) return false;
    seenIds.add(photo.id);
    if (photo.image) seenImages.add(photo.image);
    return true;
  });

  // Clean local /assets/uploads/ remnants from user avatars/banners if they don't exist locally
  const cleanUserAsset = value => {
    if (typeof value !== "string") return "";
    if (!value.startsWith("/assets/uploads/")) return value;
    const localFile = path.join(__dirname, value.replace(/^\/+/, ""));
    return fs.existsSync(localFile) ? value : "";
  };

  for (const user of db.users) {
    user.avatar = cleanUserAsset(user.avatar);
    user.banner = cleanUserAsset(user.banner);
    if (Array.isArray(user.avatarHistory)) {
      user.avatarHistory = user.avatarHistory.map(cleanUserAsset).filter(Boolean);
    }
    if (Array.isArray(user.bannerHistory)) {
      user.bannerHistory = user.bannerHistory.map(cleanUserAsset).filter(Boolean);
    }
  }

  const tempFile = `${dataFile}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(db));
  fs.renameSync(tempFile, dataFile);

  console.log(`Eşleştirme tamamlandı -> ID/isim ile: ${matchedById}, sırayla: ${matchedByOrder}, eşleşmeyen: ${unmatched}, toplam kayıt: ${db.photos.length}`);
}

main().catch(err => {
  console.error("Eşleştirme hatası:", err);
  process.exit(1);
});
