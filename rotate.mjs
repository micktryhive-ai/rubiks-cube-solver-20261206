// Whole-cube rotations for the solver driver.
//
// A rotation moves stickers between facelet slots (3D position + normal) and
// then relabels colours so the centres match their faces again, which is what
// Cube.fromFacelets requires. rotateString(s, R) returns the rotated cube in
// the solver's frame plus invFace, which maps a rotated-frame face index back
// to the original face index so a solution of the rotated cube can be mapped
// back and replayed on the original cube.
//
// Pure geometry, no I/O, no clock, no randomness.

const FACES = 'URFDLB';
// Face normals: U R F D L B (x=R, y=F, z=U).
const VEC = [[0, 0, 1], [1, 0, 0], [0, 1, 0], [0, 0, -1], [-1, 0, 0], [0, -1, 0]];

// Slot (face f, row r, col c) position in the Kociemba net:
// U: r=0 is the B side, r=2 the F side; D: r=0 is the F side; F/B/R/L as seen
// from outside the cube with U up (B's columns run R -> L, L's run B -> F).
function slotPos(f, r, c) {
  switch (f) {
    case 0: return [c - 1, r - 1, 1];
    case 1: return [1, 1 - c, 1 - r];
    case 2: return [c - 1, 1, 1 - r];
    case 3: return [c - 1, 1 - r, -1];
    case 4: return [-1, c - 1, 1 - r];
    case 5: return [1 - c, -1, 1 - r];
    default: throw new Error('bad face');
  }
}

const slotIndex = new Map();
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      slotIndex.set(slotPos(f, r, c).join(',') + '|' + VEC[f].join(','), 9 * f + 3 * r + c);
    }
  }
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

/** All 24 whole-cube rotations. Each: { up, front, slotMap } where
 *  slotMap[newSlot] = oldSlot (the sticker that moves into newSlot). */
export function rotations() {
  const out = [];
  for (let u = 0; u < 6; u++) {
    for (let f = 0; f < 6; f++) {
      if (dot(VEC[u], VEC[f]) !== 0) continue; // front must be perpendicular to up
      const r = cross(VEC[f], VEC[u]); // right = F x U (right-handed: x=R, y=F, z=U)
      // Image of a vector v=(vx,vy,vz) is vx*r + vy*f + vz*u.
      const img = (v) => add(add(scale(r, v[0]), scale(VEC[f], v[1])), scale(VEC[u], v[2]));
      const slotMap = new Array(54);
      for (let slot = 0; slot < 54; slot++) {
        const fl = (slot / 9) | 0;
        const rem = slot % 9;
        const rr = (rem / 3) | 0;
        const cc = rem % 3;
        const p2 = img(slotPos(fl, rr, cc));
        const n2 = img(VEC[fl]);
        slotMap[slotIndex.get(p2.join(',') + '|' + n2.join(','))] = slot;
      }
      out.push({ up: u, front: f, slotMap });
    }
  }
  return out;
}

/** Rotate facelet string s by rotation R.
 *  Returns { str, invFace }: str is the rotated cube in the solver's frame;
 *  invFace[rotatedFace] = original face index, for mapping moves back. */
export function rotateString(s, R) {
  const sRot = new Array(54);
  for (let newSlot = 0; newSlot < 54; newSlot++) sRot[newSlot] = s[R.slotMap[newSlot]];
  // Colour relabel: the centre of face F in sRot holds some colour; rename it to F.
  const q = new Array(6); // q[oldFaceIndex] = newFaceIndex
  for (let F = 0; F < 6; F++) q[FACES.indexOf(sRot[9 * F + 4])] = F;
  const str = sRot.map((ch) => FACES[q[FACES.indexOf(ch)]]).join('');
  const invFace = new Array(6);
  for (let old = 0; old < 6; old++) invFace[q[old]] = old;
  return { str, invFace };
}

/** Map a move number from the rotated frame back to the original frame. */
export function unrotateMove(m, invFace) {
  return invFace[(m / 3) | 0] * 3 + (m % 3);
}
