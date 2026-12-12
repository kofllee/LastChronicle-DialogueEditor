import { create } from "zustand";

// The game's own dialogue code (rules, conditions, importer) compiled to WebAssembly: engine/Program.cs.

export interface Issue {
  severity: "error" | "warning";
  sheet: string;
  row: number;
  column: string;
  message: string;
}

export interface SimSetup {
  npc: string;
  phase: string;
  cycle: number;
  flags: string[];
  playerTiles: string[];
  language: string;
  newCycle: boolean;
}

export interface SimMove { x: number; y: number; turns: number }
export interface SimPlaced { id: string; a: string; b: string; x: number; y: number; turns: number; npc: boolean }
export interface SimHand { id: string; a: string; b: string; used: boolean; moves: SimMove[] }
export interface SimCandidate { group: string; priority: number; weight: number; repeat: string; condition: string; status: string }
export interface SimLog { kind: "event" | "line" | "learn" | "system"; event: string; tile: string | null; group: string | null; speaker: string; text: string; candidates: SimCandidate[] }

export interface SimState {
  error: string | null;
  npc: string;
  conversation: string;
  columns: number;
  rows: number;
  blocked: [number, number][];
  played: SimPlaced[];
  hand: SimHand[];
  npcTiles: { id: string; a: string; b: string }[];
  turn: "Player" | "Npc" | "Finished";
  unable: string | null;
  log: SimLog[];
  learned: string[];
  playerKnows: string[];
  flags: string[];
  phase: string;
  cycle: number;
}

export interface Parsed {
  issues: Issue[];
  concepts: { id: string; name: string; nameEn: string; icon: string }[];
  tiles: { id: string; a: string; b: string }[];
  flags: { name: string; initial: boolean }[];
  npcs: { id: string; name: string; nameEn: string }[];
  boards: ParsedRow[];
  knows: ParsedRow[];
  learnable: ParsedRow[];
  triggers: { group: string; npc: string; event: string; tile: string; condition: string; priority: number; weight: number; repeat: string }[];
  lines: { group: string; step: number; speaker: string; text: string; tr: Record<string, string> }[];
}

export interface ParsedRow { npc: string; value: string; from: string; priority: number; condition: string }

interface Api {
  Validate(sheets: string): string;
  Parse(sheets: string): string;
  CheckCondition(text: string): string;
  CheckBoard(text: string): string;
  SimStart(sheets: string, setup: string): string;
  SimConversation(setup: string): string;
  SimPlayer(tile: string, x: number, y: number, turns: number): string;
  SimNpc(): string;
}

const version = import.meta.env.VITE_ENGINE_VERSION;
const enginePath = version ? `engine/${version}/` : "engine/";

export const useEngineStatus = create<{
  main: "idle" | "loading" | "ready" | "error";
  workerLoading: boolean;
}>(() => ({ main: "idle", workerLoading: false }));

let loading: Promise<Api> | null = null;
let api: Api | null = null;

export function loadEngine(): Promise<Api> {
  if (loading) return loading;
  useEngineStatus.setState({ main: "loading" });
  loading = (async () => {
    const url = new URL(enginePath + "_framework/dotnet.js", document.baseURI).href;
    const { dotnet } = await import(/* @vite-ignore */ url);
    const runtime = await dotnet.create();
    const exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
    api = exports.Api as Api;
    useEngineStatus.setState({ main: "ready" });
    return api;
  })().catch((error: unknown) => {
    loading = null;
    useEngineStatus.setState({ main: "error" });
    throw error;
  });
  return loading;
}

const json = <T>(text: string) => JSON.parse(text) as T;

// Validation runs in a worker with its own copy of the engine; if the worker cannot start, on the main thread.
let worker: Worker | null | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (v: string) => void; reject: (e: Error) => void }>();

function validateInWorker(sheets: string): Promise<string> | null {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL(enginePath + "engine-worker.js", document.baseURI), { type: "module" });
      useEngineStatus.setState({ workerLoading: true });
      worker.onmessage = (e: MessageEvent<{ id: number; result?: string; error?: string }>) => {
        useEngineStatus.setState({ workerLoading: false });
        const w = waiting.get(e.data.id);
        waiting.delete(e.data.id);
        if (e.data.error !== undefined) w?.reject(new Error(e.data.error));
        else w?.resolve(e.data.result!);
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        useEngineStatus.setState({ workerLoading: false });
        for (const w of waiting.values()) w.reject(new Error("worker failed"));
        waiting.clear();
      };
    } catch {
      worker = null;
    }
  }
  if (!worker) return null;
  const id = nextId++;
  const w = worker;
  return new Promise((resolve, reject) => {
    // A worker that does not answer is dropped; the check then runs here.
    const timer = setTimeout(() => {
      waiting.delete(id);
      w.terminate();
      if (worker === w) {
        worker = null;
        useEngineStatus.setState({ workerLoading: false });
      }
      reject(new Error("worker timeout"));
    }, 10000);
    waiting.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
    w.postMessage({ id, sheets });
  });
}

export const engine = {
  async validate(sheets: Record<string, string>) {
    const text = JSON.stringify(sheets);
    let out: string;
    try {
      out = (await validateInWorker(text)) ?? (await loadEngine()).Validate(text);
    } catch {
      out = (await loadEngine()).Validate(text);
    }
    return json<{ issues: Issue[]; summary: string }>(out);
  },
  async parse(sheets: Record<string, string>) {
    return json<Parsed>((await loadEngine()).Parse(JSON.stringify(sheets)));
  },
  checkCondition(text: string) {
    return api ? api.CheckCondition(text) : "";
  },
  checkBoard(text: string) {
    return api ? api.CheckBoard(text) : "";
  },
  async simStart(sheets: Record<string, string>, setup: SimSetup) {
    return json<SimState & { issues?: Issue[] }>((await loadEngine()).SimStart(JSON.stringify(sheets), JSON.stringify(setup)));
  },
  simConversation(setup: SimSetup) {
    return json<SimState | null>(api!.SimConversation(JSON.stringify(setup)));
  },
  simPlayer(tile: string, m: SimMove) {
    return json<SimState | null>(api!.SimPlayer(tile, m.x, m.y, m.turns));
  },
  simNpc() {
    return json<SimState | null>(api!.SimNpc());
  },
};
