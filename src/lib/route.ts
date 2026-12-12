import { useSyncExternalStore } from "react";

// Hash routes (GitHub Pages serves a single page): #/characters, #/npc/Varen, #/sim ...

// A hash that is not a route (the sign-in link returns with #access_token=...) opens the start page.
const read = () => (/^#?\/?[^=]*$/.test(location.hash) ? location.hash.replace(/^#\/?/, "") : "").split("/").map(decodeURIComponent);

let current = read();
window.addEventListener("hashchange", () => {
  current = read();
  listeners.forEach((l) => l());
});
const listeners = new Set<() => void>();

export function useRoute() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
  );
}

export const go = (...parts: string[]) => {
  location.hash = "/" + parts.map(encodeURIComponent).join("/");
};

export const href = (...parts: string[]) => "#/" + parts.map(encodeURIComponent).join("/");
