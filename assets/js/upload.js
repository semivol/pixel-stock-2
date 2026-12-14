const imageInput = document.querySelector("#imageInput");
const dropzone = document.querySelector("#dropzone");
const preview = document.querySelector("#preview");
let imageData = "";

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
    imageData = canvas.toDataURL("image/jpeg", 0.85);

    preview.src = imageData;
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
    const data = await api("/api/photos", {
      method:"POST",
      headers:{ "Content-Type":"application/json" },
      body:JSON.stringify({
        image:imageData,
        title:form.title.value,
        category:form.category.value,
        description:form.description.value
      })
    });
    form.reset();
    imageData = "";
    preview.removeAttribute("src");
    dropzone.classList.remove("has-image");
    showToast(data.message || "Görsel admin onayına gönderildi");
  } catch (error) {
    uploadError.textContent = error.message;
  }
});

checkSession();
