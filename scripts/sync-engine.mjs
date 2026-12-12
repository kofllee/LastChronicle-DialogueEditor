// Copies the engine-independent dialogue sources from the game repository into engine/Game.
// Usage: npm run sync-engine -- [path to LastChronicle]   (default: ../LastChronicle)
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const game = process.argv[2] ?? "../LastChronicle";
const dir = join(game, "Script/LastChronicle/Features/Dialogue");
const files = ["DialogueRules.cs", "DialogueBoard.cs", "DialogueSession.cs", "DialogueScript.cs", "DialogueConditions.cs", "Data/DialogueImport.cs"];
if (!existsSync(dir)) throw new Error(`Not found: ${dir}`);
for (const f of files) copyFileSync(join(dir, f), join("engine/Game", f.split("/").pop()));
console.log(`synced ${files.length} files from ${dir}`);
