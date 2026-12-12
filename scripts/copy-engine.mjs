// Copies the published WebAssembly engine into public/engine (served next to the app).
import { cpSync, rmSync } from "node:fs";

const version = process.env.VITE_ENGINE_VERSION;
if (version && !/^[\w-]+$/.test(version)) throw new Error("Invalid engine version");
const target = version ? `public/engine/${version}` : "public/engine";

rmSync("public/engine", { recursive: true, force: true });
cpSync(".engine-out/wwwroot/_framework", `${target}/_framework`, { recursive: true });
cpSync("scripts/engine-worker.js", `${target}/engine-worker.js`);
console.log("engine copied to public/engine");
