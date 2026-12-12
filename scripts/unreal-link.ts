// Dev-server link to the Unreal project on this computer (local testing, before the shared database).
// POST /__unreal/send   writes a snapshot into <game>/Saved/DialogueImport/Editor: CSV sheets, icons, snapshot.json.
// GET  /__unreal/status reads EditorImported.json next to it, which the Unreal importer writes after a successful import.
// The game folder is LC_GAME_DIR, or ../LastChronicle next to this editor.
import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

export function unrealLink(): Plugin {
  const game = path.resolve(process.env.LC_GAME_DIR ?? path.join(__dirname, "..", "..", "LastChronicle"));
  const inbox = path.join(game, "Saved", "DialogueImport", "Editor");
  const json = (res: import("node:http").ServerResponse, code: number, body: unknown) => {
    res.statusCode = code;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
  };
  return {
    name: "unreal-link",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__unreal/status", (_req, res) => {
        let has = false;
        try { has = fs.readdirSync(game).some((f) => f.endsWith(".uproject")); } catch { /* no such folder */ }
        if (!has) return json(res, 200, { linked: false, game });
        const read = (file: string) => {
          try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
        };
        json(res, 200, { linked: true, game, sent: read(path.join(inbox, "snapshot.json")), imported: read(path.join(inbox, "..", "EditorImported.json")) });
      });
      server.middlewares.use("/__unreal/send", (req, res) => {
        if (req.method !== "POST") return json(res, 405, { error: "POST only" });
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          try {
            const { snapshot, bundle } = JSON.parse(body) as {
              snapshot: { id: number; name: string; hash: string; created_at: string; created_by: string };
              bundle: { sheets: Record<string, string>; icons: Record<string, string> };
            };
            fs.rmSync(inbox, { recursive: true, force: true });
            fs.mkdirSync(path.join(inbox, "Icons"), { recursive: true });
            for (const [sheet, csv] of Object.entries(bundle.sheets)) fs.writeFileSync(path.join(inbox, `${sheet}.csv`), "﻿" + csv, "utf8");
            for (const [name, b64] of Object.entries(bundle.icons))
              fs.writeFileSync(path.join(inbox, "Icons", `${name}.png`), Buffer.from(b64.replace(/^data:[^,]*,/, ""), "base64"));
            fs.writeFileSync(path.join(inbox, "snapshot.json"), JSON.stringify(snapshot), "utf8");
            json(res, 200, { ok: true, inbox });
          } catch (e) {
            json(res, 500, { error: (e as Error).message });
          }
        });
      });
    },
  };
}
