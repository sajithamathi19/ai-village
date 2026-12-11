// The village: places, opening hours and the grid they sit on. Shared by the game, the server and the tests.

export type PlaceId =
  | "bakery" | "forge" | "dock" | "gate" | "clinic" | "garden" | "school" | "market" | "cafe" | "park"
  | "house_1" | "house_2" | "house_3" | "house_4" | "house_5" | "house_6" | "house_7" | "house_8";

export interface Place {
  id: PlaceId;
  label: string;
  emoji: string;
  /** rectangle on the tile grid */
  x: number; y: number; w: number; h: number;
  /** the tile villagers walk to (just outside the building) */
  door: { x: number; y: number };
  /** opening hours [open, close) in game hours; null = always open */
  hours: [number, number] | null;
  kind: "work" | "public" | "home";
}

export const GRID = { w: 40, h: 28 };

const P = (id: PlaceId, label: string, emoji: string, x: number, y: number, w: number, h: number,
           hours: [number, number] | null, kind: Place["kind"]): Place =>
  ({ id, label, emoji, x, y, w, h, door: { x: x + Math.floor(w / 2), y: y + h }, hours, kind });

export const PLACES: Place[] = [
  P("bakery", "Bakery", "🥖", 4, 3, 5, 3, [5, 14], "work"),
  P("forge", "Forge", "⚒️", 12, 3, 5, 3, [7, 17], "work"),
  P("school", "School", "📚", 20, 3, 6, 3, [8, 15], "work"),
  P("clinic", "Clinic", "🩺", 29, 3, 5, 3, [8, 18], "work"),
  P("market", "Market", "🧺", 4, 11, 6, 3, [9, 18], "work"),
  P("cafe", "Café", "☕", 13, 11, 5, 3, [7, 20], "public"),
  P("park", "Park", "🌳", 21, 10, 7, 4, null, "public"),
  P("garden", "Garden", "🌿", 30, 10, 5, 3, [6, 14], "work"),
  P("dock", "Dock", "⚓", 36, 16, 3, 3, [5, 13], "work"),
  P("gate", "Gate", "🛡️", 18, 24, 4, 2, [6, 22], "work"),
  P("house_1", "House 1", "🏠", 3, 18, 3, 2, null, "home"),
  P("house_2", "House 2", "🏠", 8, 18, 3, 2, null, "home"),
  P("house_3", "House 3", "🏠", 13, 18, 3, 2, null, "home"),
  P("house_4", "House 4", "🏠", 25, 18, 3, 2, null, "home"),
  P("house_5", "House 5", "🏠", 30, 18, 3, 2, null, "home"),
  P("house_6", "House 6", "🏠", 3, 22, 3, 2, null, "home"),
  P("house_7", "House 7", "🏠", 8, 22, 3, 2, null, "home"),
  P("house_8", "House 8", "🏠", 28, 22, 3, 2, null, "home"),
];

export const PLACE_BY_ID = Object.fromEntries(PLACES.map((p) => [p.id, p])) as Record<PlaceId, Place>;
export const PLACE_IDS = PLACES.map((p) => p.id);

/** Is a place open at this game hour? Homes and always-open places are open; everything closes at night. */
export function isOpen(place: Place, hour: number): boolean {
  const h = ((hour % 24) + 24) % 24;
  if (place.kind === "home") return true;
  if (!place.hours) return h >= 6 && h < 22;   // the park is lit 6:00-22:00
  const [open, close] = place.hours;
  return h >= open && h < close;
}

export function openPlaces(hour: number): PlaceId[] {
  return PLACES.filter((p) => isOpen(p, hour)).map((p) => p.id);
}

/** Tiles a villager can't walk through: building interiors (doors stay walkable) and the water. */
/** open-air places: you can walk around inside them */
export const OPEN_AIR = new Set<PlaceId>(["park", "garden"]);

export const inside = (p: Place, x: number, y: number) => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h;

export function isBlocked(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= GRID.w || y >= GRID.h) return true;
  if (x >= 35 && y >= 20) return true;   // the harbour water
  return PLACES.some((p) => !OPEN_AIR.has(p.id) && inside(p, x, y));
}

/** where people can stand at a place: inside open-air places, otherwise on the tiles around the door */
export function spotsAt(id: PlaceId): { x: number; y: number }[] {
  const p = PLACE_BY_ID[id];
  const out: { x: number; y: number }[] = [];
  if (OPEN_AIR.has(id)) {
    for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) out.push({ x, y });
    return out;
  }
  for (let dy = 0; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) {
    const t = { x: p.door.x + dx, y: p.door.y + dy };
    if (!isBlocked(t.x, t.y)) out.push(t);
  }
  return out.sort((a, b) => Math.abs(a.x - p.door.x) + Math.abs(a.y - p.door.y) - Math.abs(b.x - p.door.x) - Math.abs(b.y - p.door.y));
}
