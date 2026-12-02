/* Register the service worker and offer a discreet Install control. */
(function () {
  "use strict";

  function swUrl() {
    const script = document.currentScript;
    if (script && script.src) {
      return new URL("../sw.js", script.src).href;
    }
    const base = document.querySelector("link[rel='manifest']");
    if (base) return new URL("sw.js", base.href).href;
    return "sw.js";
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      const url = swUrl();
      const scope = new URL("./", url).href;
      navigator.serviceWorker.register(url, { scope: scope }).catch(() => {
        /* Registration can fail in private mode or on file:// — the site still works online. */
      });
    });
  }

  function isStandalone() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.navigator.standalone === true
    );
  }

  function isIosSafari() {
    const ua = window.navigator.userAgent;
    const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const webkit = /WebKit/.test(ua);
    const criOS = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    return iOS && webkit && !criOS;
  }

  function mountBar() {
    if (isStandalone()) return;
    if (sessionStorage.getItem("em-install-dismissed") === "1") return;

    const bar = document.createElement("div");
    bar.className = "install-bar";
    bar.hidden = true;
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Install Enforcement Mode");

    const text = document.createElement("p");
    const action = document.createElement("button");
    action.type = "button";
    action.className = "install-action";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "install-dismiss";
    close.setAttribute("aria-label", "Dismiss");
    close.textContent = "✕";
    close.addEventListener("click", () => {
      sessionStorage.setItem("em-install-dismissed", "1");
      bar.remove();
    });

    bar.appendChild(text);
    bar.appendChild(action);
    bar.appendChild(close);

    const header = document.querySelector(".site-header");
    if (header && header.parentNode) header.parentNode.insertBefore(bar, header.nextSibling);
    else document.body.insertBefore(bar, document.body.firstChild);

    let deferredPrompt = null;

    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      deferredPrompt = event;
      text.textContent = "Install Enforcement Mode on this device for quicker access. It still runs in your browser and does not go through an app store.";
      action.textContent = "Install";
      action.hidden = false;
      bar.hidden = false;
    });

    action.addEventListener("click", async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      try {
        await deferredPrompt.userChoice;
      } catch (err) {
        /* User dismissed or the browser cancelled. */
      }
      deferredPrompt = null;
      bar.remove();
    });

    window.addEventListener("appinstalled", () => {
      deferredPrompt = null;
      bar.remove();
    });

    if (isIosSafari()) {
      text.textContent = "To install on iPhone or iPad: tap Share, then Add to Home Screen.";
      action.hidden = true;
      bar.hidden = false;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountBar);
  } else {
    mountBar();
  }
})();
