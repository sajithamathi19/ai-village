// Breadth-first pathfinding on the tile grid (uniform cost, so BFS gives shortest paths).
import { GRID, isBlocked } from "./world";

export interface Tile { x: number; y: number }

export function findPath(from: Tile, to: Tile): Tile[] {
  if (from.x === to.x && from.y === to.y) return [];
  const key = (t: Tile) => t.y * GRID.w + t.x;
  const prev = new Map<number, number>([[key(from), -1]]);
  const queue: Tile[] = [from];
  const goal = key(to);
  while (queue.length) {
    const cur = queue.shift()!;
    if (key(cur) === goal) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = { x: cur.x + dx, y: cur.y + dy };
      if (n.x < 0 || n.y < 0 || n.x >= GRID.w || n.y >= GRID.h) continue;   // off the map (keys would wrap rows)
      const k = key(n);
      if (prev.has(k) || (isBlocked(n.x, n.y) && k !== goal)) continue;
      prev.set(k, key(cur));
      queue.push(n);
    }
  }
  if (!prev.has(goal)) return [];
  const path: Tile[] = [];
  for (let k = goal; k !== key(from); k = prev.get(k)!) path.push({ x: k % GRID.w, y: Math.floor(k / GRID.w) });
  return path.reverse();
}
