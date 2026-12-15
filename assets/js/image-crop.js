window.PixelCrop = (function () {
  function normalizeFile(file, maxDim = 1600) {
    return new Promise((resolve, reject) => {
      if (!file) {
        reject(new Error("Dosya seçilmedi."));
        return;
      }
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || 1;
          const h = img.naturalHeight || 1;
          const scale = Math.min(1, maxDim / Math.max(w, h));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext("2d", { alpha: false });
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", 0.9));
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("Görsel okunamadı."));
      };
      img.src = objectUrl;
    });
  }

  function create(editor, options) {
    const canvas = editor.querySelector("canvas");
    const zoom = editor.querySelector("[data-crop-zoom]");
    const reset = editor.querySelector("[data-crop-reset]");
    const context = canvas.getContext("2d");
    let image = null;
    let scale = 1;
    let panX = 0;
    let panY = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const targetWidth = options.type === "banner" ? 1600 : 512;
    const targetHeight = options.type === "banner" ? 600 : 512;

    function getLayout(width, height) {
      const base = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const renderedWidth = image.naturalWidth * base * scale;
      const renderedHeight = image.naturalHeight * base * scale;
      const maxPanX = Math.max(0, (renderedWidth - width) / (2 * width));
      const maxPanY = Math.max(0, (renderedHeight - height) / (2 * height));
      return { renderedWidth, renderedHeight, maxPanX, maxPanY };
    }

    function clampPan() {
      if (!image) return;
      const { maxPanX, maxPanY } = getLayout(targetWidth, targetHeight);
      panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
      panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
    }

    function fitCanvas() {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      draw();
    }

    function draw() {
      if (!image) return;
      const width = canvas.width;
      const height = canvas.height;
      context.clearRect(0, 0, width, height);
      const { renderedWidth, renderedHeight } = getLayout(width, height);
      const x = (width - renderedWidth) / 2 + panX * width;
      const y = (height - renderedHeight) / 2 + panY * height;
      context.drawImage(image, x, y, renderedWidth, renderedHeight);
    }

    function cropSource() {
      if (!image) return "";
      clampPan();
      const { renderedWidth, renderedHeight } = getLayout(targetWidth, targetHeight);
      const x = (targetWidth - renderedWidth) / 2 + panX * targetWidth;
      const y = (targetHeight - renderedHeight) / 2 + panY * targetHeight;
      const output = document.createElement("canvas");
      output.width = targetWidth;
      output.height = targetHeight;
      const outCtx = output.getContext("2d", { alpha: false });
      outCtx.fillStyle = "#082a43";
      outCtx.fillRect(0, 0, targetWidth, targetHeight);
      outCtx.drawImage(image, x, y, renderedWidth, renderedHeight);
      return output.toDataURL("image/jpeg", 0.92);
    }

    function setSource(source) {
      if (!source) return;
      editor.classList.remove("hidden");
      const next = new Image();
      next.crossOrigin = "anonymous";
      next.onload = () => {
        image = next;
        scale = 1;
        panX = 0;
        panY = 0;
        zoom.value = "1";
        clampPan();
        requestAnimationFrame(fitCanvas);
        options.onChange(cropSource());
      };
      next.src = source;
    }

    zoom.addEventListener("input", () => {
      scale = Number(zoom.value);
      clampPan();
      draw();
      if (image) options.onChange(cropSource());
    });
    reset.addEventListener("click", () => {
      scale = 1;
      panX = 0;
      panY = 0;
      zoom.value = "1";
      clampPan();
      draw();
      if (image) options.onChange(cropSource());
    });
    canvas.addEventListener("pointerdown", event => {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", event => {
      if (!dragging || !image) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      panX += (event.clientX - lastX) / rect.width;
      panY += (event.clientY - lastY) / rect.height;
      clampPan();
      lastX = event.clientX;
      lastY = event.clientY;
      draw();
      options.onChange(cropSource());
    });
    canvas.addEventListener("pointerup", () => { dragging = false; });
    canvas.addEventListener("pointercancel", () => { dragging = false; });
    window.addEventListener("resize", fitCanvas);

    return { setSource };
  }

  return { create, normalizeFile };
})();
