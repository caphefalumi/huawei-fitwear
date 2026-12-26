import { describe, expect, it } from "bun:test"

import { estimateGravity, slow } from "./slow.mjs"

const G = 9.81
const DT = 0.01

/** Synthesizes a rotating forearm curl: 1 s rest followed by 10 s sinusoidal rotation + tangential accel. */
function makeRotatingForearm(periodSec = 2.0, ampRad = Math.PI / 2, radiusM = 0.3) {
  const rows = []
  const omega0 = (2 * Math.PI) / periodSec
  for (let i = 0; i < 1100; i++) {
    const t = i * DT
    let phi = 0
    let phiDot = 0
    let phiDDot = 0
    if (t >= 1.0) {
      const s = t - 1.0
      phi = ampRad * Math.sin(omega0 * s)
      phiDot = ampRad * omega0 * Math.cos(omega0 * s)
      phiDDot = -ampRad * omega0 * omega0 * Math.sin(omega0 * s)
    }
    // Rotating gravity in body frame when forearm pitches around x-axis by phi:
    const gx = 0
    const gy = G * Math.sin(phi)
    const gz = G * Math.cos(phi)
    // True linear tangential acceleration along body y-axis scales as 1/f^2 when slowed:
    const ayLin = radiusM * phiDDot
    rows.push([gx, gy + ayLin, gz, phiDot, 0, 0])
  }
  return rows
}

describe("gravity-preserving slow()", () => {
  it("preserves rotating gravity amplitude at 2x slow tempo while scaling gyro by 1/2", () => {
    const rows = makeRotatingForearm(2.0, Math.PI / 2, 0.0)
    const slowed = slow(rows, 2.0)

    const peakYOrig = Math.max(...rows.map((r) => Math.abs(r[1])))
    const peakYSlow = Math.max(...slowed.map((r) => Math.abs(r[1])))
    // Old mean-subtracted slow() collapsed this to ~25% of G; gravity-preserving keeps ~100%.
    expect(peakYSlow / peakYOrig).toBeGreaterThan(0.96)
    expect(peakYSlow / peakYOrig).toBeLessThan(1.04)

    const peakGyroOrig = Math.max(...rows.map((r) => Math.abs(r[3])))
    const peakGyroSlow = Math.max(...slowed.map((r) => Math.abs(r[3])))
    expect(peakGyroSlow / peakGyroOrig).toBeCloseTo(0.5, 2)
  })

  it("scales pure translational linear acceleration by 1/f^2 without altering gravity", () => {
    const rows = []
    for (let i = 0; i < 800; i++) {
      const t = i * DT
      const aLin = t >= 1.0 ? 4.0 * Math.sin(2 * Math.PI * (t - 1.0)) : 0
      rows.push([0, aLin, G, 0, 0, 0])
    }
    const slowed = slow(rows, 2.0)
    const peakLinSlow = Math.max(...slowed.map((r) => Math.abs(r[1])))
    // 4.0 / 2^2 = 1.0 m/s^2 (small bleed from ACC_BLEND=0.02 stays tight)
    expect(peakLinSlow).toBeGreaterThan(0.95)
    expect(peakLinSlow).toBeLessThan(1.15)

    const avgZ = slowed.reduce((s, r) => s + r[2], 0) / slowed.length
    expect(avgZ).toBeCloseTo(G, 1)
  })

  it("tracks rotating gravity closely on a combined rotation + tangential acceleration curl", () => {
    const rows = makeRotatingForearm(2.0, Math.PI / 2, 0.25)
    const gEst = estimateGravity(rows)
    // Check gravity norm stays constant at G across the entire curl.
    for (const g of gEst) {
      expect(Math.hypot(g[0], g[1], g[2])).toBeCloseTo(G, 1)
    }
  })
})
