
export function triangulateFace(points) {
  const count = points.length;

  if (count < 4) return [];

  const coords = points.map(p => [p.x, p.y]);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const [x, y] of coords) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  const d = Math.max(maxX - minX, maxY - minY) || 1;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  coords.push(
    [cx - 20 * d, cy - 10 * d],
    [cx, cy + 20 * d],
    [cx + 20 * d, cy - 10 * d]
  );

  function circumcircle(a, b, c) {
    const [ax, ay] = coords[a];
    const [bx, by] = coords[b];
    const [cx2, cy2] = coords[c];

    const den =
      2 * (
        ax * (by - cy2) +
        bx * (cy2 - ay) +
        cx2 * (ay - by)
      );

    if (Math.abs(den) < 1e-12) return null;

    const aa = ax * ax + ay * ay;
    const bb = bx * bx + by * by;
    const cc = cx2 * cx2 + cy2 * cy2;

    const ux =
      (aa * (by - cy2) +
       bb * (cy2 - ay) +
       cc * (ay - by)) / den;

    const uy =
      (aa * (cx2 - bx) +
       bb * (ax - cx2) +
       cc * (bx - ax)) / den;

    return [
      ux,
      uy,
      (ux - ax) ** 2 + (uy - ay) ** 2
    ];
  }

  let triangles = [
    [count, count + 1, count + 2]
  ];

  for (let p = 0; p < count; p++) {
    const bad = [];

    for (let i = 0; i < triangles.length; i++) {
      const circle = circumcircle(...triangles[i]);

      if (!circle) continue;

      const dx = coords[p][0] - circle[0];
      const dy = coords[p][1] - circle[1];

      if (
        dx * dx + dy * dy <= circle[2] + 1e-10
      ) {
        bad.push(i);
      }
    }

    const edges = new Map();

    for (const ti of bad) {
      const t = triangles[ti];

      for (const [a, b] of [
        [t[0], t[1]],
        [t[1], t[2]],
        [t[2], t[0]]
      ]) {
        const key =
          a < b ? `${a},${b}` : `${b},${a}`;

        const old = edges.get(key);

        if (old) {
          old.count++;
        } else {
          edges.set(key, { a, b, count: 1 });
        }
      }
    }

    const removed = new Set(bad);

    triangles = triangles.filter(
      (_, i) => !removed.has(i)
    );

    for (const edge of edges.values()) {
      if (edge.count === 1) {
        triangles.push([
          edge.a,
          edge.b,
          p
        ]);
      }
    }
  }

  return triangles
    .filter(t => t.every(i => i < count))
    .flat();
}
