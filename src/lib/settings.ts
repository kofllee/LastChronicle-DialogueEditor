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
  applyChecker();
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

// Warm greys of the theme (stone, hue ~70), not the cool blue-grey that stood out against the beige panels.
const checkerDefaults = { dark: "#3d3934", light: "#e6e1d8" };
type Palette = keyof typeof checkerDefaults;
const checkerKey = (mode: Palette) => "lc-concept-background-" + mode;
const activePalette = (): Palette => isDark(useSettings.getState().theme) ? "dark" : "light";

// Preserve a previous custom choice only for the theme in use at migration.
const legacy = localStorage.getItem("lc-concept-background");
if (legacy) {
  const key = checkerKey(activePalette());
  if (!localStorage.getItem(key) && legacy !== "#808080") localStorage.setItem(key, legacy);
  localStorage.removeItem("lc-concept-background");
}

export const useChecker = create<{ mode: Palette; color: string }>(() => ({
  mode: activePalette(), color: checkerDefaults[activePalette()],
}));

function applyChecker() {
  const mode = activePalette();
  const color = localStorage.getItem(checkerKey(mode)) || checkerDefaults[mode];
  useChecker.setState({ mode, color });
  const style = document.documentElement.style;
  style.setProperty("--checker", color);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const linear = (v: number) => v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  const light = .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b) > .179;
  style.setProperty("--tile-caption", light ? "#080808" : "#fff");
  style.setProperty("--stencil-filter", light ? "brightness(0)" : "brightness(0) invert(1)");
}

export function setChecker(color?: string) {
  const key = checkerKey(activePalette());
  if (color) localStorage.setItem(key, color);
  else localStorage.removeItem(key);
  applyChecker();
}

window.addEventListener("storage", (event) => {
  if (!event.key || event.key === checkerKey(activePalette())) applyChecker();
});

apply(useSettings.getState());
media.addEventListener("change", () => apply(useSettings.getState()));
