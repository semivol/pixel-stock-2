(function () {
  const storageKey = "pixelstock-theme";

  function applyTheme(theme) {
    document.body.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.theme = theme;

    document.querySelectorAll(".theme-toggle").forEach((button) => {
      const dark = theme === "dark";
      button.setAttribute("aria-label", dark ? "Açık moda geç" : "Koyu moda geç");
      button.setAttribute("aria-pressed", String(dark));
      button.title = dark ? "Açık mod" : "Koyu mod";
    });
  }

  const themeIconSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>';

  function createButton() {
    let button = document.querySelector("#themeButton");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.id = "themeButton";

      const headerActions = document.querySelector(".header-actions");
      const topbar = document.querySelector(".account-topbar, .messages-topbar, .profile-topbar, .upload-topbar");
      const sidebarTop = document.querySelector(".sidebar-top");
      const sidebar = document.querySelector(".sidebar");

      if (headerActions) headerActions.prepend(button);
      else if (topbar) topbar.append(button);
      else if (sidebarTop) sidebarTop.append(button);
      else if (sidebar) sidebar.prepend(button);
    }
    button.classList.add("icon-button", "theme-toggle");
    button.innerHTML = themeIconSvg;
    return button;
  }

  function init() {
    const savedTheme = localStorage.getItem(storageKey);
    const initialTheme = savedTheme === "dark" ? "dark" : "light";
    applyTheme(initialTheme);

    const button = createButton();
    applyTheme(initialTheme);
    button.addEventListener("click", () => {
      const nextTheme = document.body.classList.contains("dark") ? "light" : "dark";
      localStorage.setItem(storageKey, nextTheme);
      applyTheme(nextTheme);
    });
  }

  if (document.body) init();
  else document.addEventListener("DOMContentLoaded", init);
})();
