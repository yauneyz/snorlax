"""Procedural jungle ambience + a lone bird call (no samples, no model).

    pipeline/py pipeline/ambience.py <out_dir> [--seconds 46] [--seed 16]

Writes <out_dir>/ambience.wav (forest air, cicadas, scattered distant birds) and
<out_dir>/bird.wav (one clear, slightly distant call for a comedic beat). 48 kHz stereo.
ACE-Step turns "field recording" prompts into percussion, so the nature bed is synthesised.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR = 48000


def band(x, lo, hi, order=4):
    return sosfilt(butter(order, [lo, hi], btype="band", fs=SR, output="sos"), x)


def lowpass(x, hz):
    return sosfilt(butter(4, hz, btype="low", fs=SR, output="sos"), x)


def pink(n, rng):
    w = np.fft.rfft(rng.standard_normal(n))
    f = np.arange(len(w))
    f[0] = 1
    return np.fft.irfft(w / np.sqrt(f), n)


def smooth_noise(n, rate_hz, rng):
    """Slow random envelope in [0, 1]."""
    k = max(2, int(n / SR * rate_hz) + 2)
    pts = rng.random(k)
    return np.interp(np.linspace(0, k - 1, n), np.arange(k), pts)


def tone(freq_curve, amp_curve):
    phase = 2 * np.pi * np.cumsum(freq_curve) / SR
    return np.sin(phase) * amp_curve


def env(n, attack=0.01, release=0.05):
    t = np.arange(n) / SR
    d = n / SR
    return np.clip(np.minimum(t / attack, (d - t) / release), 0, 1) ** 1.5


def whistle(rng):
    """Rising/falling pure whistles, repeated."""
    out = []
    f0, f1 = rng.uniform(2200, 3200), rng.uniform(3000, 4200)
    for _ in range(rng.integers(2, 5)):
        n = int(SR * rng.uniform(0.09, 0.16))
        fc = np.linspace(f0, f1, n) if rng.random() < 0.6 else np.linspace(f1, f0, n)
        out += [tone(fc, env(n, 0.01, 0.04)), np.zeros(int(SR * rng.uniform(0.05, 0.12)))]
    return np.concatenate(out)


def trill(rng):
    """Fast warbling trill."""
    n = int(SR * rng.uniform(0.35, 0.7))
    t = np.arange(n) / SR
    fc = rng.uniform(3500, 5000) + rng.uniform(300, 700) * np.sin(2 * np.pi * rng.uniform(18, 30) * t)
    return tone(fc, env(n, 0.03, 0.15) * (0.6 + 0.4 * np.sin(2 * np.pi * 22 * t) ** 2))


def call(rng, f0=None):
    """Two-note 'tu-wee' call with a little harmonic."""
    f0 = f0 or rng.uniform(1800, 2500)
    a = int(SR * 0.16)
    b = int(SR * 0.28)
    fa = np.full(a, f0) * np.linspace(1.0, 0.97, a)
    fb = np.linspace(f0 * 1.15, f0 * 1.6, b)
    na = tone(fa, env(a, 0.012, 0.05)) + 0.15 * tone(2 * fa, env(a, 0.012, 0.05))
    nb = tone(fb, env(b, 0.02, 0.12)) + 0.15 * tone(2 * fb, env(b, 0.02, 0.12))
    return np.concatenate([na, np.zeros(int(SR * 0.07)), nb])


def room(x, rng, wet=0.35, decay=0.9):
    """Cheap outdoor reverb: exponentially decaying noise impulse."""
    n = int(SR * decay)
    ir = rng.standard_normal(n) * np.exp(-np.arange(n) / (SR * decay / 5))
    ir = lowpass(ir, 6000)
    ir /= np.abs(ir).sum() / 8
    return (1 - wet) * x + wet * fftconvolve(x, ir)[: len(x)]


def place(buf, sig, at, gain, pan):
    i = int(at * SR)
    j = min(len(buf), i + len(sig))
    if i >= len(buf):
        return
    buf[i:j, 0] += sig[: j - i] * gain * np.cos(pan * np.pi / 2)
    buf[i:j, 1] += sig[: j - i] * gain * np.sin(pan * np.pi / 2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out_dir")
    ap.add_argument("--seconds", type=float, default=46)
    ap.add_argument("--seed", type=int, default=16)
    a = ap.parse_args()
    rng = np.random.default_rng(a.seed)
    n = int(a.seconds * SR)
    out = np.zeros((n, 2))

    # forest air: pink noise, band-limited, breathing slowly
    for ch in range(2):
        air = band(pink(n, rng), 150, 2500)
        air *= 0.6 + 0.4 * smooth_noise(n, 0.25, rng)
        out[:, ch] += air / np.abs(air).max() * 0.10

    # cicadas / insects: high band noise pulsed at ~40 Hz, swelling in and out
    t = np.arange(n) / SR
    for ch, rate in ((0, 41.0), (1, 37.5)):
        ins = band(rng.standard_normal(n), 4800, 7800)
        ins *= (0.5 + 0.5 * np.sin(2 * np.pi * rate * t)) ** 3
        ins *= smooth_noise(n, 0.12, rng) ** 2
        out[:, ch] += ins / np.abs(ins).max() * 0.05

    # scattered distant birds
    kinds = [whistle, trill, call]
    at = rng.uniform(0.3, 1.5)
    while at < a.seconds - 1:
        sig = room(lowpass(kinds[rng.integers(0, 3)](rng), 7000), rng, wet=0.55)
        place(out, sig, at, rng.uniform(0.05, 0.13), rng.uniform(0.1, 0.9))
        at += rng.uniform(0.8, 2.6)

    out /= max(1.0, np.abs(out).max() / 0.7)
    d = Path(a.out_dir)
    d.mkdir(parents=True, exist_ok=True)
    wavfile.write(d / "ambience.wav", SR, (out * 32767).astype(np.int16))

    # the lone bird: one clear call, then an answer further off
    bird = np.zeros((int(SR * 1.6), 2))
    place(bird, room(call(rng, 2300), rng, wet=0.4), 0.0, 0.55, 0.62)
    place(bird, room(lowpass(call(rng, 2150), 5000), rng, wet=0.6), 0.75, 0.22, 0.3)
    bird /= max(1.0, np.abs(bird).max() / 0.8)
    wavfile.write(d / "bird.wav", SR, (bird * 32767).astype(np.int16))
    print(d / "ambience.wav", d / "bird.wav")


if __name__ == "__main__":
    main()
