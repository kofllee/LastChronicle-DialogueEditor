import type { Edge, EventNode, GraphNode } from "./model";

// Immutable edits of an NPC's dialogue tree. "start" is the root whose children are the event nodes.
export const ROOT = "start";

type Root = { id: string; children: Edge[] };

const asRoot = (events: EventNode[]): Root => ({ id: ROOT, children: events.map((node) => ({ chance: null, node })) });
const fromRoot = (r: Root) => r.children.map((e) => e.node as EventNode);

function map(n: Root | GraphNode, id: string, fn: (n: Root | GraphNode) => Root | GraphNode): Root | GraphNode {
  if (n.id === id) return fn(n);
  let changed = false;
  const children = n.children.map((e) => {
    const next = map(e.node, id, fn) as GraphNode;
    if (next !== e.node) changed = true;
    return next === e.node ? e : { ...e, node: next };
  });
  return changed ? { ...n, children } : n;
}

const edit = (events: EventNode[], id: string, fn: (n: Root | GraphNode) => Root | GraphNode) =>
  fromRoot(map(asRoot(events), id, fn) as Root);

export const updateNode = <T extends GraphNode>(events: EventNode[], id: string, fn: (n: T) => T) =>
  edit(events, id, (n) => fn(n as T));

// Whole percents in proportion to the weights, summing exactly to total (largest remainders get the leftover points).
export function spread(weights: number[], total = 100): number[] {
  if (!weights.length) return [];
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
  const w = sum > 0 ? weights.map((x) => Math.max(0, x)) : weights.map(() => 1);
  const all = sum > 0 ? sum : w.length;
  const raw = w.map((x) => (x / all) * total);
  const out = raw.map(Math.floor);
  let left = Math.round(total) - out.reduce((a, b) => a + b, 0);
  for (const i of raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]).map(([, i]) => i)) {
    if (left <= 0) break;
    out[i]++;
    left--;
  }
  return out;
}

// Chances as the game plays them: blanks share what is left of 100%, then the whole is scaled to 100.
const shares = (children: Edge[]) => {
  const given = children.reduce((s, e) => s + (e.chance ?? 0), 0);
  const empty = children.filter((e) => e.chance == null).length;
  const raw = children.map((e) => e.chance ?? (empty ? Math.max(0, 100 - given) / empty : 0));
  const total = raw.reduce((x, y) => x + y, 0);
  return total > 0 ? raw.map((x) => (x / total) * 100) : raw; // weights in the game: real shares

};
const isPoolOf = (children: Edge[]) => children.some((e) => e.chance != null);

// A new branch of a pool gets an equal share; the others give it up in proportion.
export const addChild = (events: EventNode[], parent: string, node: GraphNode, chance: number | null = null) =>
  edit(events, parent, (n) => {
    if (!isPoolOf(n.children)) return { ...n, children: [...n.children, { chance, node }] };
    const k = n.children.length + 1;
    const mine = Math.round(100 / k);
    const rest = spread(shares(n.children), 100 - mine);
    return { ...n, children: [...n.children.map((e, i) => ({ ...e, chance: rest[i] })), { chance: mine, node }] };
  });

export function removeNode(events: EventNode[], id: string) {
  const strip = (n: Root | GraphNode): Root | GraphNode => {
    let children = n.children.filter((e) => e.node.id !== id);
    // The branches left in a pool share its 100% again, in the same proportions.
    if (children.length < n.children.length && isPoolOf(n.children) && children.length) {
      const p = spread(shares(n.children).filter((_, i) => n.children[i].node.id !== id));
      children = children.map((e, i) => ({ ...e, chance: p[i] }));
    }
    return { ...n, children: children.map((e) => ({ ...e, node: strip(e.node) as GraphNode })) };
  };
  return fromRoot(strip(asRoot(events)) as Root);
}

export const moveChild = (events: EventNode[], parent: string, index: number, delta: number) =>
  edit(events, parent, (n) => {
    const to = index + delta;
    if (to < 0 || to >= n.children.length) return n;
    const children = [...n.children];
    [children[index], children[to]] = [children[to], children[index]];
    return { ...n, children };
  });

// A branch dragged to another place among its siblings (drag and drop in the automatic layout).
export const moveChildTo = (events: EventNode[], parent: string, from: number, to: number) =>
  edit(events, parent, (n) => {
    if (from === to || to < 0 || to >= n.children.length) return n;
    const children = [...n.children];
    const [item] = children.splice(from, 1);
    children.splice(to, 0, item);
    return { ...n, children };
  });

// One branch gets its percent; the others share the rest in their current proportions, so the total stays 100%.
export const setChance = (events: EventNode[], parent: string, index: number, chance: number) =>
  edit(events, parent, (n) => {
    const v = n.children.length === 1 ? 100 : Math.min(100, Math.max(0, Math.round(chance)));
    const old = shares(n.children);
    const others = spread(old.filter((_, i) => i !== index), 100 - v);
    let k = 0;
    return { ...n, children: n.children.map((e, i) => ({ ...e, chance: i === index ? v : others[k++] })) };
  });

// Exact chances for all branches of a pool (the chance window edits them together).
export const setChances = (events: EventNode[], parent: string, chances: number[]) =>
  edit(events, parent, (n) => ({ ...n, children: n.children.map((e, i) => ({ ...e, chance: chances[i] ?? e.chance })) }));

// One branch gets v; branches the author already set (locked) keep theirs, the others share the rest in proportion.
// When every other branch is locked, they all give way. The total stays 100.
export function rebalance(values: number[], index: number, v: number, locked: Set<number>): number[] {
  const others = values.map((_, i) => i).filter((i) => i !== index);
  const free = others.filter((i) => !locked.has(i));
  const give = free.length ? free : others;
  const fixed = others.filter((i) => !give.includes(i)).reduce((s, i) => s + values[i], 0);
  const mine = Math.min(100 - fixed, Math.max(0, Math.round(v)));
  const rest = spread(give.map((i) => values[i]), 100 - fixed - mine);
  const out = [...values];
  out[index] = mine;
  give.forEach((i, k) => (out[i] = rest[k]));
  return out;
}

// All children become a pool with equal whole shares (34 / 33 / 33), or back to ordered.
export const setPool = (events: EventNode[], parent: string, pool: boolean) =>
  edit(events, parent, (n) => {
    const eq = spread(n.children.map(() => 1));
    return { ...n, children: n.children.map((e, i) => ({ ...e, chance: pool ? eq[i] : null })) };
  });

// Wraps a node into a new parent (e.g. a condition above lines).
export const wrapNode = (events: EventNode[], id: string, wrapper: GraphNode) => {
  const go = (n: Root | GraphNode): Root | GraphNode => ({
    ...n,
    children: n.children.map((e) =>
      e.node.id === id ? { ...e, node: { ...wrapper, children: [{ chance: null, node: e.node }] } as GraphNode } : { ...e, node: go(e.node) as GraphNode },
    ),
  });
  return fromRoot(go(asRoot(events)) as Root);
};
