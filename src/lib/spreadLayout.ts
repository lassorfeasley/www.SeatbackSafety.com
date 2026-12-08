export type SpreadFace = {
  face: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
};

export function orderedSpread(faces: number[], booklet: boolean) {
  const ordered = [...new Set(faces)].sort((a, b) => a - b);
  if (ordered.length < 2) return null;
  if (booklet) return ordered.length === 2 && ordered[0] < 0 && ordered[1] === 1 - ordered[0] ? ordered : null;
  return ordered.every((face, i) => Math.sign(face) === Math.sign(ordered[0]) &&
    (i === 0 || face === ordered[i - 1] + 1)) ? ordered : null;
}

const angleDifference = (a: number, b: number) => Math.abs(((a - b + 180) % 360 + 360) % 360 - 180);

// Only adjacent, similarly tall crops from the same physical scan describe a spread.
function sampleDivisions(ordered: number[], aspect: number, scan: SpreadFace[]) {
  if (scan.length !== ordered.length) return null;
  const panels = [...scan].sort((a, b) => a.face - b.face);
  const first = panels[0];
  if (panels.some((p, i) => p.face !== ordered[i] ||
      ![p.x, p.y, p.width, p.height, p.rotation].every(Number.isFinite) || p.width <= 0 || p.height <= 0 ||
      angleDifference(p.rotation, first.rotation) > 1.5 || Math.abs(p.height / first.height - 1) > .12 ||
      Math.abs(p.y - first.y) > first.height * .12 ||
      (i > 0 && Math.abs(p.x - panels[i - 1].x - panels[i - 1].width) > .12 * Math.min(p.width, panels[i - 1].width)))) return null;
  const width = panels.reduce((sum, p) => sum + p.width, 0);
  if (Math.abs(Math.log(width / first.height / aspect)) > .18) return null;
  let x = 0;
  return [0, ...panels.map(p => (x += p.width) / width)];
}

export function inferredSpread(face: number, booklet: boolean, aspect: number, history: SpreadFace[][]) {
  const layouts = new Map<string, number[]>();
  for (const sample of history) {
    const faces = orderedSpread(sample.map(p => p.face), booklet);
    if (faces?.includes(face) && sampleDivisions(faces, aspect, sample)) layouts.set(faces.join(','), faces);
  }
  return layouts.size === 1 ? [...layouts.values()][0] : null;
}

export function learnedDivisions(ordered: number[], aspect: number, history: SpreadFace[][]) {
  const matches = history.map(sample => sampleDivisions(ordered, aspect, sample)).filter((v): v is number[] => !!v);
  return Array.from({ length: ordered.length + 1 }, (_, i) => {
    if (!matches.length) return i / ordered.length;
    const values = matches.map(edges => edges[i]).sort((a, b) => a - b);
    return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
  });
}

// Saved neighbors on this scan define the actual hinge when retrying a missing face.
export function anchorDivisions(edges: number[], ordered: number[], saved: SpreadFace[],
  paper: { x: number; width: number }, rotation: number) {
  const result = [...edges];
  for (const p of saved) {
    const i = ordered.indexOf(p.face);
    if (i < 0 || angleDifference(rotation, p.rotation) > .1) continue;
    if (i > 0) result[i] = (p.x - paper.x) / paper.width;
    if (i + 1 < ordered.length) result[i + 1] = (p.x + p.width - paper.x) / paper.width;
  }
  return result.every((v, i) => Number.isFinite(v) && (!i || v > result[i - 1])) ? result : edges;
}
