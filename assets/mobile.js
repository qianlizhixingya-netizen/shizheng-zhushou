(function () {
  "use strict";

  let deferredPrompt = null;
  const overlay = document.getElementById("mobileOverlay");
  const installButton = document.getElementById("installAppBtn");

  function openGuide() {
    if (!overlay) return;
    overlay.hidden = false;
    document.body.classList.add("is-locked");
    requestAnimationFrame(() => overlay.classList.add("is-open"));
    const closeButton = overlay.querySelector("[data-mobile-close]");
    if (closeButton) closeButton.focus({ preventScroll: true });
  }

  function closeGuide() {
    if (!overlay || overlay.hidden) return;
    overlay.classList.remove("is-open");
    document.body.classList.remove("is-locked");
    window.setTimeout(() => { overlay.hidden = true; }, 220);
    if (installButton) installButton.focus({ preventScroll: true });
  }

  async function handleInstall() {
    if (deferredPrompt) {
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      try {
        await promptEvent.prompt();
        await promptEvent.userChoice;
        return;
      } catch (error) {
        openGuide();
        return;
      }
    }
    openGuide();
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event;
  });

  window.addEventListener("appinstalled", () => {
    document.documentElement.classList.add("is-standalone");
    if (installButton) installButton.title = "已安装到主屏幕";
  });

  if (installButton) installButton.addEventListener("click", handleInstall);
  if (overlay) {
    overlay.addEventListener("click", (event) => {
      if (event.target.closest("[data-mobile-close]")) closeGuide();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !overlay.hidden) closeGuide();
    });
  }

  const refreshButton = document.getElementById("mobileRefreshBtn");
  if (refreshButton) {
    refreshButton.addEventListener("click", () => {
      const url = new URL(window.location.href);
      url.searchParams.set("refresh", String(Date.now()));
      window.location.href = url.toString();
    });
  }

  const status = document.getElementById("mobileOnlineStatus");
  function updateOnlineStatus() {
    if (!status) return;
    status.textContent = navigator.onLine ? "已联网：打开页面会自动获取最新简报" : "当前离线：将显示上次保存的内容";
    status.classList.toggle("is-offline", !navigator.onLine);
  }
  window.addEventListener("online", updateOnlineStatus);
  window.addEventListener("offline", updateOnlineStatus);
  updateOnlineStatus();

  if ("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
})();
