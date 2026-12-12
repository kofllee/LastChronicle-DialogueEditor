import { create } from "zustand";

// Per-browser view settings: interface scale and theme.
export type Theme = "light" | "dark" | "system";
type Settings = { scale: number; theme: Theme };
const KEY = "lc-settings";
const load = (): Settings => ({ scale: 100, theme: "system", ...JSON.parse(localStorage.getItem(KEY) ?? "{}") });

const media = matchMedia("(prefers-color-scheme: dark)");
function apply(s: Settings) {
  document.documentElement.style.fontSize = `${s.scale}%`;
  document.documentElement.classList.toggle("dark", s.theme === "dark" || (s.theme === "system" && media.matches));
}

export const isDark = (theme: Theme) => theme === "dark" || (theme === "system" && media.matches);

export const useSettings = create<Settings & { patch: (v: Partial<Settings>) => void }>((set, get) => ({
  ...load(),
  patch: (v) => {
    set(v);
    const { scale, theme } = get();
    localStorage.setItem(KEY, JSON.stringify({ scale, theme }));
    apply({ scale, theme });
  },
}));

apply(useSettings.getState());
media.addEventListener("change", () => apply(useSettings.getState()));
