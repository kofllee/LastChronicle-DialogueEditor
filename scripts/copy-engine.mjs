// Copies the published WebAssembly engine into public/engine (served next to the app).
import { cpSync, rmSync } from "node:fs";

rmSync("public/engine", { recursive: true, force: true });
cpSync(".engine-out/wwwroot/_framework", "public/engine/_framework", { recursive: true });
console.log("engine copied to public/engine");
