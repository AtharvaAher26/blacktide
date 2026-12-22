#!/usr/bin/env python3
"""Cuts the game's sound effects out of public-domain (CC0) source recordings.

Usage: python3 tools/make-audio.py SOURCE_DIR
SOURCE_DIR holds the unpacked downloads listed in public/assets/CREDITS.md.
Needs numpy, scipy and soundfile. The results are committed, so this only has to be
run again if the selection changes.
"""
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfilt

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = Path(__file__).resolve().parent.parent / 'public' / 'assets' / 'audio'
RATE = 44100
GUNS = SRC / 'guns' / 'Prepared SFX Library'

# name: (file, approximate start in seconds, length in seconds)
SHOTS = {
    'pistol_1': ('Walther PPQ/X_39P.wav', 1.41, 0.9), 'pistol_2': ('Walther PPQ/X_39P.wav', 6.44, 0.9),
    'pistol_far': ('Walther PPQ/X_31P.wav', 1.09, 1.6),
    'smg_1': ('Carl Gustav M45/G_31P.wav', 0.31, 0.75), 'smg_2': ('Carl Gustav M45/G_31P.wav', 3.50, 0.75),
    'smg_3': ('Carl Gustav M45/G_31P.wav', 6.73, 0.75), 'smg_far': ('Carl Gustav M45/G_20P.wav', 5.27, 1.5),
    'ar_1': ('AR-15/D_32P.wav', 0.70, 1.1), 'ar_2': ('AR-15/D_32P.wav', 5.65, 1.1),
    'ar_far': ('AR-15/D_24P.wav', 0.55, 1.8),
    'lmg_1': ('AK-47/C_28P.wav', 0.61, 1.1), 'lmg_2': ('AK-47/C_28P.wav', 3.26, 1.1), 'lmg_3': ('AK-47/C_28P.wav', 6.02, 1.1),
    'lmg_far': ('AK-47/C_36P.wav', 0.63, 1.9),
    'shotgun_1': ('Nova/O_21P.wav', 0.43, 1.4), 'shotgun_2': ('Nova/O_21P.wav', 3.47, 1.4),
    'shotgun_far': ('Nova/O_17P.wav', 0.69, 2.0),
    'sniper_1': ('Mosin Nagant/M_21P.wav', 1.03, 2.2), 'sniper_2': ('Mosin Nagant/M_21P.wav', 5.02, 2.2),
    'sniper_far': ('Mosin Nagant/M_26P.wav', 6.10, 2.6),
}

# name: (file, start, length, peak)
OTHER = {
    'boom_1': ('ex0.wav', 0.0, 0.98, 0.95), 'boom_2': ('chunky.mp3', 0.02, 2.4, 0.95),
    'boom_far': ('far.mp3', 0.06, 2.6, 0.8),
    'reload_rifle': ('assaultriflereload1_0.wav', 0.25, 1.15, 0.8),
    'reload_pistol': ('gunreload1.wav', 0.11, 1.35, 0.8),
    'reload_shell': ('shotguncock_0.wav', 0.04, 0.38, 0.8),
    'step_grass_1': ('steps/leaves01.ogg', 0, 0.45, 0.7), 'step_grass_2': ('steps/leaves02.ogg', 0, 0.45, 0.7),
    'step_gravel': ('steps/gravel.ogg', 0, 0.45, 0.7), 'step_stone': ('steps/stone01.ogg', 0, 0.45, 0.7),
    'step_wood_1': ('steps/wood01.ogg', 0, 0.45, 0.7), 'step_wood_2': ('steps/wood02.ogg', 0, 0.45, 0.7),
    'step_wood_3': ('steps/wood03.ogg', 0, 0.45, 0.7),
}


def load(path):
    x, sr = sf.read(path, dtype='float64', always_2d=True)
    # one channel only: averaging two spaced microphones smears the transient
    x = x[:, int(np.argmax((x ** 2).sum(axis=0)))]
    if sr != RATE:
        g = np.gcd(sr, RATE)
        x = resample_poly(x, RATE // g, sr // g)
    return x


def onset(x, around):
    """First sample of the transient within 60 ms of `around`."""
    lo, hi = max(0, int((around - 0.06) * RATE)), min(len(x), int((around + 0.12) * RATE))
    seg = np.abs(x[lo:hi])
    hits = np.flatnonzero(seg > seg.max() * 0.12)
    return max(0, lo + int(hits[0]) - int(0.002 * RATE))


def finish(y, peak, fade=0.35):
    y = sosfilt(butter(2, 35, 'highpass', fs=RATE, output='sos'), y)
    y *= peak / max(1e-6, np.abs(y).max())
    n = int(len(y) * fade)
    y[-n:] *= np.cos(np.linspace(0, np.pi / 2, n)) ** 2
    k = int(0.0015 * RATE)
    y[:k] *= np.linspace(0, 1, k)
    return y.astype(np.float32)


def write(name, y):
    sf.write(OUT / f'{name}.mp3', y, RATE, format='MP3', subtype='MPEG_LAYER_III', compression_level=0.45)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    cache = {}
    for name, (rel, at, length) in SHOTS.items():
        x = cache.get(rel)
        if x is None:
            x = cache[rel] = load(GUNS / rel)
        a = onset(x, at)
        write(name, finish(x[a:a + int(length * RATE)].copy(), 0.93, 0.55))
    for name, (rel, at, length, peak) in OTHER.items():
        x = load(SRC / rel)[int(at * RATE):]
        # drop leading silence so a footstep lands when the foot does
        hits = np.flatnonzero(np.abs(x) > np.abs(x).max() * 0.1)
        a = max(0, int(hits[0]) - int(0.004 * RATE)) if name.startswith(('step', 'boom')) else 0
        write(name, finish(x[a:a + int(length * RATE)].copy(), peak, 0.25))
    total = sum(p.stat().st_size for p in OUT.glob('*.mp3'))
    print(f'{len(list(OUT.glob("*.mp3")))} files, {total / 1024:.0f} KB')


if __name__ == '__main__':
    main()
