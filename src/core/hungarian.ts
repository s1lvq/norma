/**
 * Deterministic Hungarian (Kuhn-Munkres) algorithm for rectangular maximum-weight
 * bipartite assignment.
 * Returns matched [rowIndex, colIndex] pairs for rowIndex in [0..n-1], colIndex in [0..m-1].
 */
export function solveMaxWeightAssignment(weights: number[][]): Array<[number, number]> {
  const n = weights.length;
  if (n === 0) return [];
  const m = weights[0]?.length ?? 0;
  if (m === 0) return [];

  // Transpose if rows > cols so standard Jonker-Volgenant/Kuhn-Munkres O(n^2 * m) runs cleanly with n <= m
  const transposed = n > m;
  const rows = transposed ? m : n;
  const cols = transposed ? n : m;

  // Build cost matrix for minimization: cost = maxWeight - weight
  let maxW = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      if (weights[i][j] > maxW) maxW = weights[i][j];
    }
  }

  const a: number[][] = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
  for (let i = 1; i <= rows; i++) {
    for (let j = 1; j <= cols; j++) {
      const w = transposed ? weights[j - 1][i - 1] : weights[i - 1][j - 1];
      a[i][j] = maxW - w;
    }
  }

  const INF = 1e15;
  const u = new Array(rows + 1).fill(0);
  const v = new Array(cols + 1).fill(0);
  const p = new Array(cols + 1).fill(0);
  const way = new Array(cols + 1).fill(0);

  for (let i = 1; i <= rows; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(cols + 1).fill(INF);
    const used = new Array(cols + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF;
      let j1 = 0;
      for (let j = 1; j <= cols; j++) {
        if (!used[j]) {
          const cur = a[i0][j] - u[i0] - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
      }
      for (let j = 0; j <= cols; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const result: Array<[number, number]> = [];
  for (let j = 1; j <= cols; j++) {
    if (p[j] !== 0) {
      const r = p[j] - 1;
      const c = j - 1;
      if (transposed) {
        result.push([c, r]);
      } else {
        result.push([r, c]);
      }
    }
  }
  result.sort((x, y) => x[0] - y[0]);
  return result;
}
