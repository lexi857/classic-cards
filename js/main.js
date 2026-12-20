import { initRouter } from "./core/router.js";

initRouter("#app", "#modal-root");

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => {
      console.warn("Classic Cards: service worker registration failed.", err);
    });
  });
}
