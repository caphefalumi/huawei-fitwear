"""Port of slow.mjs: turns a 100 Hz wrist recording into the same movement done f times slower."""

import math

import numpy as np

DT = 0.01
ACC_BLEND = 0.002


def gravity(rows):
    """Body-frame gravity of each row: turned by the gyro, pulled gently to the accelerometer."""
    acc, gyr = rows[:, :3], rows[:, 3:]
    mean = acc[:50].mean(0)
    norm = float(np.linalg.norm(mean))
    size = norm if 8.0 < norm < 11.5 else 9.81
    g = tuple(mean / norm * size) if norm > 1e-6 else (0.0, 0.0, size)
    out = np.empty((len(rows), 3))
    out[0] = g
    acc, gyr = acc.tolist(), gyr.tolist()
    for i in range(1, len(rows)):
        wx, wy, wz = gyr[i]
        speed = math.sqrt(wx * wx + wy * wy + wz * wz)
        angle = speed * DT
        if angle >= 1e-9:
            # The body turns by +w, so gravity turns by -w in its frame (Rodrigues' formula).
            kx, ky, kz = -wx / speed, -wy / speed, -wz / speed
            c, s = math.cos(angle), math.sin(angle)
            d = (kx * g[0] + ky * g[1] + kz * g[2]) * (1 - c)
            g = (
                g[0] * c + (ky * g[2] - kz * g[1]) * s + kx * d,
                g[1] * c + (kz * g[0] - kx * g[2]) * s + ky * d,
                g[2] * c + (kx * g[1] - ky * g[0]) * s + kz * d,
            )
        ax, ay, az = acc[i]
        size_now = math.sqrt(ax * ax + ay * ay + az * az)
        if 0.5 * size < size_now < 1.5 * size:
            k = ACC_BLEND * size / size_now
            keep = 1 - ACC_BLEND
            x, y, z = keep * g[0] + k * ax, keep * g[1] + k * ay, keep * g[2] + k * az
            n = math.sqrt(x * x + y * y + z * z)
            if n > 1e-6:
                g = (x / n * size, y / n * size, z / n * size)
        out[i] = g
    return out


def slow(rows, f):
    """The rows f times slower: gravity keeps its size, other acceleration shrinks by 1/f², gyro by 1/f."""
    if f == 1:
        return rows
    g = gravity(rows)
    at = np.arange(int((len(rows) - 1) * f)) / f
    j = np.floor(at).astype(int)
    a = (at - j)[:, None]

    def stretch(v):
        return v[j] + (v[j + 1] - v[j]) * a

    return np.hstack([stretch(g) + stretch(rows[:, :3] - g) / f**2, stretch(rows[:, 3:]) / f])
