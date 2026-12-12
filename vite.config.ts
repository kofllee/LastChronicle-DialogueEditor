import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { unrealLink } from "./scripts/unreal-link";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), unrealLink()],
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  server: { port: 5180 },
});
