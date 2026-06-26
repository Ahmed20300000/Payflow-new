import { createRoot } from "react-dom/client";
import App from "./App";
import "./alpino.css";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);

// Register the PWA service worker only in a real production build. The Replit
// dev preview runs inside a cross-origin iframe where SW registration is
// unreliable, so we gate it to PROD to keep the dev experience clean.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const base = import.meta.env.BASE_URL;
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .catch((err) => console.warn("[pwa] service worker registration failed", err));
  });
}
