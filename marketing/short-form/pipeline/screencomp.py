"""Replace a chroma-green laptop/phone screen in a generated clip with real UI footage.

    screencomp.py clip.mp4 screen.(mp4|png) out.mp4 [--offset S] [--fit stretch|cover] [--gain 0.92]

Per frame: key the green, fit the screen quad (largest green blob → convex hull → 4 corners),
smooth the corners over time, perspective-warp the UI into the quad, and composite with the
key as alpha so hands/objects passing in front of the screen stay in front. The original
audio is copied through.
"""
from __future__ import annotations

import argparse
import subprocess

import cv2
import numpy as np
from scipy.signal import savgol_filter


def green_alpha(bgr: np.ndarray) -> np.ndarray:
    f = bgr.astype(np.float32)
    b, g, r = f[..., 0], f[..., 1], f[..., 2]
    greenness = g - np.maximum(r, b)
    return np.clip((greenness - 25) / 60, 0, 1)


def quad_from_mask(alpha: np.ndarray) -> np.ndarray | None:
    m = (alpha > 0.5).astype(np.uint8) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return None
    c = max(cnts, key=cv2.contourArea)
    if cv2.contourArea(c) < 0.01 * alpha.size:
        return None
    hull = cv2.convexHull(c)
    peri = cv2.arcLength(hull, True)
    quad = None
    for eps in np.linspace(0.005, 0.08, 40):
        ap = cv2.approxPolyDP(hull, eps * peri, True)
        if len(ap) == 4:
            quad = ap.reshape(4, 2).astype(np.float32)
            break
    if quad is None:
        quad = cv2.boxPoints(cv2.minAreaRect(c)).astype(np.float32)
    # order TL, TR, BR, BL
    s = quad.sum(1)
    d = np.diff(quad, axis=1).ravel()
    return np.array([quad[np.argmin(s)], quad[np.argmin(d)], quad[np.argmax(s)], quad[np.argmax(d)]], np.float32)


def expand(q: np.ndarray, px: float) -> np.ndarray:
    c = q.mean(0)
    v = q - c
    n = np.linalg.norm(v, axis=1, keepdims=True)
    return q + v / n * px


class Screen:
    def __init__(self, path: str, fps: float):
        self.still = None
        if path.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
            self.still = cv2.imread(path)
        else:
            cap = cv2.VideoCapture(path)
            self.sfps = cap.get(cv2.CAP_PROP_FPS) or fps
            self.frames = []
            while True:
                ok, fr = cap.read()
                if not ok:
                    break
                self.frames.append(fr)

    def at(self, t: float) -> np.ndarray:
        if self.still is not None:
            return self.still
        i = int(round(t * self.sfps))
        return self.frames[max(0, min(len(self.frames) - 1, i))]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("clip")
    ap.add_argument("screen")
    ap.add_argument("out")
    ap.add_argument("--offset", type=float, default=0.0, help="screen time at clip t=0")
    ap.add_argument("--gain", type=float, default=0.9, help="screen brightness")
    ap.add_argument("--blur", type=float, default=0.6)
    ap.add_argument("--rotate", type=int, default=0, help="rotate screen content 90*k (for phones)")
    ap.add_argument("--start", type=float, default=0.0, help="only composite from this clip time (s)")
    ap.add_argument("--end", type=float, default=1e9, help="…until this clip time (s)")
    ap.add_argument("--fit", choices=["stretch", "cover"], default="stretch",
                    help="cover: crop the UI to the plate's screen aspect (around --focus) instead of stretching")
    ap.add_argument("--focus", default="0.5,0.5", help="cover crop centre, as fractions of the UI frame")
    a = ap.parse_args()

    cap = cv2.VideoCapture(a.clip)
    fps = cap.get(cv2.CAP_PROP_FPS)
    frames = []
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        frames.append(fr)
    h, w = frames[0].shape[:2]

    alphas = [green_alpha(f) if a.start <= i / fps <= a.end else np.zeros(f.shape[:2], np.float32) for i, f in enumerate(frames)]
    quads = [quad_from_mask(al) for al in alphas]
    valid = [q is not None for q in quads]
    if not any(valid):
        raise SystemExit("no green screen found")
    # fill gaps with nearest valid, then smooth each coordinate
    idx = np.arange(len(quads))
    vi = idx[valid]
    arr = np.stack([quads[i] if quads[i] is not None else quads[vi[np.argmin(abs(vi - i))]] for i in idx])
    if len(arr) >= 9:
        arr = savgol_filter(arr, 9, 2, axis=0)

    qw = np.linalg.norm(arr[:, 1] - arr[:, 0], axis=1).mean()
    qh = np.linalg.norm(arr[:, 3] - arr[:, 0], axis=1).mean()
    plate_aspect = qw / qh
    if qh > qw and not a.rotate and a.fit == "stretch":
        print(f"WARNING: screen quad is portrait ({qw:.0f}x{qh:.0f}). Fine for a steep side angle (perspective); "
              "if the laptop is facing the camera, the UI will be squashed — use `fit: cover` or regenerate the still.")
    scr = Screen(a.screen, fps)
    proc = subprocess.Popen(
        ["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
         "-i", a.clip, "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-crf", "14", "-preset", "slow", "-pix_fmt", "yuv420p", "-c:a", "copy", a.out],
        stdin=subprocess.PIPE,
    )
    for i, fr in enumerate(frames):
        if not valid[i] and alphas[i].mean() < 0.002:
            proc.stdin.write(fr.tobytes())
            continue
        content = scr.at(a.offset + i / fps)
        if a.rotate:
            content = np.rot90(content, a.rotate).copy()
        if a.fit == "cover":
            ch0, cw0 = content.shape[:2]
            fx, fy = (float(v) for v in a.focus.split(","))
            if cw0 / ch0 > plate_aspect:  # UI wider than the screen: crop width
                nw = int(ch0 * plate_aspect)
                x = int(min(max(fx * cw0 - nw / 2, 0), cw0 - nw))
                content = content[:, x : x + nw]
            else:
                nh = int(cw0 / plate_aspect)
                y = int(min(max(fy * ch0 - nh / 2, 0), ch0 - nh))
                content = content[y : y + nh]
        ch, cw = content.shape[:2]
        src = np.float32([[0, 0], [cw, 0], [cw, ch], [0, ch]])
        q = expand(arr[i].astype(np.float32), 1.5)
        M = cv2.getPerspectiveTransform(src, q)
        warped = cv2.warpPerspective(content, M, (w, h), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_CONSTANT)
        quadmask = cv2.warpPerspective(np.ones((ch, cw), np.float32), M, (w, h), flags=cv2.INTER_LINEAR)
        if a.blur > 0:
            warped = cv2.GaussianBlur(warped, (0, 0), a.blur)
        warped = warped.astype(np.float32) * a.gain
        # alpha: inside the quad, wherever the plate is green (occluders stay in front)
        key = cv2.GaussianBlur(alphas[i], (0, 0), 0.8)
        al = np.clip(np.maximum(key, quadmask * (key > 0.15)), 0, 1) * quadmask
        al = cv2.erode(al, np.ones((2, 2), np.uint8)) if False else al
        base = fr.astype(np.float32)
        # despill green fringes outside the screen
        g = base[..., 1]
        mx = np.maximum(base[..., 0], base[..., 2])
        spill = (alphas[i] > 0.02) & (al < 0.5)
        base[..., 1] = np.where(spill, np.minimum(g, mx + 6), g)
        outf = base * (1 - al[..., None]) + warped * al[..., None]
        # faint sensor grain over the screen so it sits in the plate
        noise = np.random.normal(0, 2.2, outf.shape[:2]).astype(np.float32)[..., None]
        outf += noise * al[..., None]
        proc.stdin.write(np.clip(outf, 0, 255).astype(np.uint8).tobytes())
    proc.stdin.close()
    proc.wait()
    print(f"composited {len(frames)} frames, quad found in {sum(valid)}")


if __name__ == "__main__":
    main()
