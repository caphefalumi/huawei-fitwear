// Physics-consistent time-stretching for 6-axis smartwatch IMU streams (100 Hz).
//
// An accelerometer measures a_meas(t) = g_body(t) + a_lin(t). When a movement is performed
// f times slower, angular velocity scales by 1/f and linear dynamic acceleration scales by
// 1/f^2, while the rotating body-frame gravity vector g_body(t) keeps constant magnitude.
// Subtracting a single set-wide mean accelerometer vector mistakenly scales rotating gravity
// by 1/f^2 during curls, raises, and rows. Here we track g_body(t) with a 6-DOF complementary
// filter (Rodrigues gyro rotation + gentle accelerometer drift correction) before scaling only
// a_lin(t) = a_meas(t) - g_body(t).

const DT = 0.01 // 100 Hz grid from prep_mmfit.py
const ACC_BLEND = 0.002 // ~5 s time constant: rejects 0.25-2 Hz rep acceleration while removing gyro drift

function norm3(v) {
  return Math.hypot(v[0], v[1], v[2])
}

/** Rotates vector v around unit axis k by angle theta (Rodrigues' rotation formula). */
function rotateVec(v, wx, wy, wz, dt) {
  const wNorm = Math.hypot(wx, wy, wz)
  const theta = wNorm * dt
  if (theta < 1e-9) return [v[0], v[1], v[2]]
  // Body frame rotates by +w*dt, so an earth-fixed vector (gravity) rotates by -w*dt in body frame.
  const kx = -wx / wNorm
  const ky = -wy / wNorm
  const kz = -wz / wNorm
  const c = Math.cos(theta)
  const s = Math.sin(theta)
  const dot = kx * v[0] + ky * v[1] + kz * v[2]
  const cx = ky * v[2] - kz * v[1]
  const cy = kz * v[0] - kx * v[2]
  const cz = kx * v[1] - ky * v[0]
  return [
    v[0] * c + cx * s + kx * dot * (1 - c),
    v[1] * c + cy * s + ky * dot * (1 - c),
    v[2] * c + cz * s + kz * dot * (1 - c),
  ]
}

/** Estimates per-sample body-frame gravity vector g(t) for 100 Hz 6-axis rows. */
export function estimateGravity(rows) {
  if (rows.length === 0) return []

  // Segments start with ~3 s of pre-set rest (prep_mmfit.py), so the first 0.5 s gives g0 and |g|.
  const initN = Math.min(50, rows.length)
  let gx = 0
  let gy = 0
  let gz = 0
  for (let i = 0; i < initN; i++) {
    gx += rows[i][0]
    gy += rows[i][1]
    gz += rows[i][2]
  }
  gx /= initN
  gy /= initN
  gz /= initN
  const initNorm = Math.hypot(gx, gy, gz)
  const gMag = initNorm > 8.0 && initNorm < 11.5 ? initNorm : 9.81
  let g =
    initNorm > 1e-6
      ? [(gx / initNorm) * gMag, (gy / initNorm) * gMag, (gz / initNorm) * gMag]
      : [0, 0, gMag]

  const gravity = new Array(rows.length)
  gravity[0] = g
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    const pred = rotateVec(g, r[3], r[4], r[5], DT)
    const aNorm = norm3(r)
    if (aNorm > 0.5 * gMag && aNorm < 1.5 * gMag) {
      const ax = (r[0] / aNorm) * gMag
      const ay = (r[1] / aNorm) * gMag
      const az = (r[2] / aNorm) * gMag
      const bx = (1 - ACC_BLEND) * pred[0] + ACC_BLEND * ax
      const by = (1 - ACC_BLEND) * pred[1] + ACC_BLEND * ay
      const bz = (1 - ACC_BLEND) * pred[2] + ACC_BLEND * az
      const bNorm = Math.hypot(bx, by, bz)
      g = bNorm > 1e-6 ? [(bx / bNorm) * gMag, (by / bNorm) * gMag, (bz / bNorm) * gMag] : pred
    } else {
      g = pred
    }
    gravity[i] = g
  }
  return gravity
}

/**
 * Resamples 100 Hz 6-axis IMU rows by tempo factor f (>1 = slower):
 * - rotating body-frame gravity g(t) is time-stretched without shrinking amplitude;
 * - linear dynamic acceleration (a(t) - g(t)) is time-stretched and scaled by 1/f^2;
 * - angular velocity gyro(t) is time-stretched and scaled by 1/f.
 */
export function slow(rows, f) {
  if (f === 1 || rows.length < 2) return rows.map((r) => [...r])
  const gravity = estimateGravity(rows)
  const lin = rows.map((r, i) => [r[0] - gravity[i][0], r[1] - gravity[i][1], r[2] - gravity[i][2]])
  const n = Math.floor((rows.length - 1) * f)
  const invF = 1 / f
  const invF2 = invF * invF

  return Array.from({ length: n }, (_, i) => {
    const x = i / f
    const j = Math.floor(x)
    const a = x - j
    const g0 = gravity[j]
    const g1 = gravity[j + 1]
    const l0 = lin[j]
    const l1 = lin[j + 1]
    const r0 = rows[j]
    const r1 = rows[j + 1]
    return [
      g0[0] + (g1[0] - g0[0]) * a + (l0[0] + (l1[0] - l0[0]) * a) * invF2,
      g0[1] + (g1[1] - g0[1]) * a + (l0[1] + (l1[1] - l0[1]) * a) * invF2,
      g0[2] + (g1[2] - g0[2]) * a + (l0[2] + (l1[2] - l0[2]) * a) * invF2,
      (r0[3] + (r1[3] - r0[3]) * a) * invF,
      (r0[4] + (r1[4] - r0[4]) * a) * invF,
      (r0[5] + (r1[5] - r0[5]) * a) * invF,
    ]
  })
}
