export type Rect = Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
}>;

export function intersect(a: Rect, b: Rect): Rect | undefined {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  return left < right && top < bottom
    ? { left, top, right, bottom }
    : undefined;
}

export function hitRect<T extends { rect: Rect }>(
  items: readonly T[],
  x: number,
  y: number,
): T | undefined {
  let hit: T | undefined;
  let smallest = Infinity;
  for (const item of items) {
    const { left, top, right, bottom } = item.rect;
    if (x < left || x >= right || y < top || y >= bottom) continue;
    const area = (right - left) * (bottom - top);
    if (area >= smallest) continue;
    hit = item;
    smallest = area;
  }
  return hit;
}
