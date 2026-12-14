const imageInput = document.querySelector("#imageInput");
const dropzone = document.querySelector("#dropzone");
const preview = document.querySelector("#preview");
let imageData = "";
let thumbnailData = "";

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "İşlem gerçekleştirilemedi.");
  return data;
}

const uploadError = document.querySelector("#uploadError");

async function checkSession() {
  try {
    const data = await api("/api/session");
    if (!data.user) {
      uploadError.textContent = "Fotoğraf yüklemek için ana sayfadan giriş yapmalısınız.";
    }
  } catch {}
}

imageInput.addEventListener("change", () => {
  const file = imageInput.files[0];
  if (!file) return;
  uploadError.textContent = "";
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  image.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    imageData = "";
    thumbnailData = "";
    imageInput.value = "";
    preview.removeAttribute("src");
    dropzone.classList.remove("has-image");
    uploadError.textContent = "Seçilen dosya geçerli bir görsel olarak okunamadı.";
  };
  image.onload = () => {
    const maxSize = 1600;
    const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d", { alpha: false }).drawImage(image, 0, 0, canvas.width, canvas.height);
    imageData = canvas.toDataURL("image/jpeg", 0.82);

    const thumbMax = 480;
    const thumbScale = Math.min(1, thumbMax / Math.max(image.naturalWidth, image.naturalHeight));
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = Math.max(1, Math.round(image.naturalWidth * thumbScale));
    thumbCanvas.height = Math.max(1, Math.round(image.naturalHeight * thumbScale));
    thumbCanvas.getContext("2d", { alpha: false }).drawImage(image, 0, 0, thumbCanvas.width, thumbCanvas.height);
    thumbnailData = thumbCanvas.toDataURL("image/jpeg", 0.65);

    preview.src = thumbnailData || imageData;
    preview.decoding = "async";
    dropzone.classList.add("has-image");
    URL.revokeObjectURL(objectUrl);
  };
  image.src = objectUrl;
});

document.querySelector("#uploadForm").addEventListener("submit", async event => {
  event.preventDefault();
  uploadError.textContent = "";
  if (!imageData) {
    uploadError.textContent = "Lütfen bir görsel seçin.";
    return;
  }
  const form = event.currentTarget;
  try {
    await api("/api/photos", {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({
        image:imageData,
        thumbnail:thumbnailData,
        title:form.title.value,
        category:form.category.value,
        description:form.description.value
      })
    });
    form.reset();
    imageData = "";
    thumbnailData = "";
    preview.removeAttribute("src");
    dropzone.classList.remove("has-image");
    showToast("Görsel admin onayına gönderildi");
  } catch (error) {
    uploadError.textContent = error.message;
  }
});

checkSession();
