(function () {
  var currentYear = new Date().getFullYear();
  var footer = document.createElement("footer");
  footer.className = "site-footer";
  footer.innerHTML =
    '<div class="footer-inner">' +
      '<div class="footer-grid">' +
        '<div class="footer-brand-column">' +
          '<a class="footer-brand" href="/" aria-label="Pixel Stock ana sayfa">' +
            '<span class="footer-brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>' +
            '<span>Pixel <b>Stock</b></span>' +
          '</a>' +
          '<p class="footer-about">Yaratıcıların keşfetmesi, paylaşması ve ilham alması için özenle hazırlanmış görsel topluluğu.</p>' +
          '<div class="footer-social" aria-label="Sosyal medya">' +
            '<a href="https://www.instagram.com/" target="_blank" rel="noopener noreferrer" aria-label="Instagram">IG</a>' +
            '<a href="https://www.pinterest.com/" target="_blank" rel="noopener noreferrer" aria-label="Pinterest">P</a>' +
            '<a href="mailto:iletisim@pixelstock.com" aria-label="E-posta">✉</a>' +
          '</div>' +
        '</div>' +
        '<div class="footer-column">' +
          '<h3>Keşfet</h3>' +
          '<a href="/?category=Tümü">Tüm görseller</a>' +
          '<a href="/?category=Doğa">Doğa</a>' +
          '<a href="/?category=Plaj">Plaj</a>' +
          '<a href="/?category=Şehir">Şehir</a>' +
          '<a href="/?category=Portre">Portre</a>' +
        '</div>' +
        '<div class="footer-column">' +
          '<h3>Pixel Stock</h3>' +
          '<a href="/?tab=upload">Fotoğraf yükle</a>' +
          '<a href="/messages.html">Mesajlar</a>' +
          '<a href="/account.html">Hesabım</a>' +
          '<button type="button" data-footer-modal="Hakkımızda">Hakkımızda</button>' +
          '<button type="button" data-footer-modal="Yardım">Yardım Merkezi</button>' +
        '</div>' +
      '</div>' +
      '<div class="footer-bottom">' +
        '<span>© ' + currentYear + ' Pixel Stock. Tüm hakları saklıdır.</span>' +
        '<div class="footer-bottom-links">' +
          '<button type="button" data-footer-modal="Gizlilik">Gizlilik</button>' +
          '<button type="button" data-footer-modal="Kullanım Şartları">Kullanım Şartları</button>' +
          '<button type="button" id="backToTop">Başa dön ↑</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  document.body.appendChild(footer);

  var modal = document.createElement("div");
  modal.className = "footer-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML =
    '<article class="footer-modal-card">' +
      '<button class="footer-modal-close" type="button" aria-label="Kapat">×</button>' +
      '<h2 id="footerModalTitle"></h2>' +
      '<p id="footerModalText"></p>' +
    '</article>';
  document.body.appendChild(modal);

  var modalContent = {
    "Hakkımızda": "Pixel Stock, görsel yaratıcılarını bir araya getiren bağımsız bir topluluk platformudur.",
    "Yardım": "Fotoğraf yüklemek için yükleme sayfasını açın. Yeni hesaplar önce onay sürecinden geçer.",
    "Gizlilik": "Hesap bilgilerin yalnızca platform işlevleri için kullanılır. Tarayıcınızda saklanan oturum verilerini istediğiniz zaman çıkış yaparak silebilirsiniz.",
    "Kullanım Şartları": "Yüklediğiniz görsellerin kullanım hakkına sahip olduğunuzdan emin olun. Telif hakkı ihlali veya uygunsuz içerikleri topluluk bildirme araçlarıyla bildirebilirsiniz."
  };

  document.querySelectorAll("[data-footer-modal]").forEach(function (button) {
    button.addEventListener("click", function () {
      var title = button.getAttribute("data-footer-modal");
      document.getElementById("footerModalTitle").textContent = title;
      document.getElementById("footerModalText").textContent = modalContent[title] || "";
      modal.classList.add("open");
    });
  });

  modal.addEventListener("click", function (event) {
    if (event.target === modal || event.target.classList.contains("footer-modal-close")) {
      modal.classList.remove("open");
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") modal.classList.remove("open");
  });

  document.getElementById("backToTop").addEventListener("click", function () {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  var params = new URLSearchParams(window.location.search);
  var category = params.get("category");
  if ((window.location.pathname === "/" || window.location.pathname === "/index.html") && category) {
    window.setTimeout(function () {
      var filter = document.querySelector('[data-category="' + CSS.escape(category) + '"]');
      if (filter) filter.click();
      var gallery = document.getElementById("gallery");
      if (gallery) gallery.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
  }
})();
