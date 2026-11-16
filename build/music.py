#!/usr/bin/env python3
"""Synthesize an original 20s upbeat electronic ad bed (124 BPM) + transition SFX.

Writes build/music.wav (stereo, 48 kHz). Structure follows the edit:
0-5s groove build with riser -> 5s impact/drop -> full groove -> 18s final hit + tail.
"""
import os, numpy as np, wave

SR = 48000; DUR = 22.0; N = int(SR * DUR)
BPM = 124; BEAT = 60 / BPM
rng = np.random.default_rng(3)
L = np.zeros(N); R = np.zeros(N)

def t_(n): return np.arange(n) / SR
def add(sig, start, pan=0.0, gain=1.0):
    i = int(start * SR)
    if i >= N: return
    sig = sig[: N - i] * gain
    L[i:i + len(sig)] += sig * (1 - max(0, pan))
    R[i:i + len(sig)] += sig * (1 + min(0, pan))

def env(n, a=0.002, d=0.2):
    t = t_(n); return np.minimum(1, t / a) * np.exp(-t / d)

def kick():
    n = int(0.45 * SR); t = t_(n)
    f = 45 + 110 * np.exp(-t * 28)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.tanh(2.2 * np.sin(ph) * np.exp(-t * 6.5))

def clap():
    n = int(0.25 * SR); t = t_(n)
    nz = rng.standard_normal(n)
    nz = np.convolve(nz, np.ones(4) / 4, "same") - np.convolve(nz, np.ones(40) / 40, "same")
    e = sum(np.exp(-np.maximum(0, t - k * 0.011) * 35) * (t >= k * 0.011) for k in range(3))
    return nz * e * 0.5

def hat(open_=False):
    n = int((0.18 if open_ else 0.05) * SR)
    nz = rng.standard_normal(n); nz = nz - np.convolve(nz, np.ones(6) / 6, "same")
    return nz * env(n, 0.001, 0.06 if open_ else 0.014) * 0.35

def saw(f, n, detune=(0.0,), phase0=0.0):
    t = t_(n); out = np.zeros(n)
    for d in detune:
        ff = f * (1 + d)
        out += 2 * ((t * ff + phase0 + d * 7) % 1) - 1
    return out / len(detune)

def lowpass(x, cutoff):
    a = np.exp(-2 * np.pi * cutoff / SR); y = np.zeros_like(x); s = 0.0
    for i in range(len(x)):
        s = (1 - a) * x[i] + a * s; y[i] = s
    return y

def note(m): return 440 * 2 ** ((m - 69) / 12)

# chord progression (vi-IV-I-V in C: Am F C G), 2 beats per chord -> energetic
prog = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]
bass_roots = [45, 41, 36, 43]

bar = 4 * BEAT
nbeats = int(DUR / BEAT) + 1
DROP = 5.0
for b in range(nbeats):
    tb = b * BEAT
    if tb >= 21.0: break
    full = tb >= DROP - 1e-6
    # kick: half-time feel before drop, four-on-floor after
    if full or b % 2 == 0:
        add(kick(), tb, gain=0.9 if full else 0.6)
    if full and b % 2 == 1:
        add(clap(), tb, gain=0.55)
    # hats on offbeats
    add(hat(open_=full), tb + BEAT / 2, pan=0.3, gain=0.8 if full else 0.5)
    if full:
        add(hat(), tb + BEAT / 4, pan=-0.3, gain=0.35); add(hat(), tb + 3 * BEAT / 4, pan=-0.3, gain=0.35)

# chords: sidechained detuned saws, plucky before drop, sustained after
pad = np.zeros(N)
for c in range(int(DUR / (2 * BEAT)) + 1):
    tc = c * 2 * BEAT
    if tc >= 21.0: break
    ch = prog[c % 4]
    n = int(2 * BEAT * SR)
    s = sum(saw(note(m + 12), n, detune=(-0.006, 0, 0.007)) for m in ch) / 3
    e = env(n, 0.005, 0.18 if tc < DROP else 0.9)
    i = int(tc * SR); seg = (s * e)[: N - i]
    pad[i:i + len(seg)] += seg
pad = lowpass(pad, 2600)
# sidechain pump
tt = np.arange(N) / SR
pump = 1 - 0.65 * np.exp(-((tt % BEAT)) * 9)
pump[tt < DROP] = 1
L += pad * pump * 0.28; R += np.roll(pad, 240) * pump * 0.28

# bass: offbeat 8ths after drop
bass = np.zeros(N)
for b in range(nbeats):
    tb = b * BEAT
    if tb < DROP or tb >= 21.0: continue
    root = bass_roots[int(tb / (2 * BEAT)) % 4]
    n = int(BEAT / 2 * SR)
    s = np.tanh(1.8 * saw(note(root), n)) * env(n, 0.004, 0.12)
    i = int((tb + BEAT / 2) * SR); seg = s[: N - i]
    bass[i:i + len(seg)] += seg
bass = lowpass(bass, 700)
L += bass * 0.45; R += bass * 0.45

# lead arp after drop (bright)
arp_pat = [0, 7, 12, 7, 3, 7, 12, 15]
for k in range(int((21.0 - DROP) / (BEAT / 2))):
    tk = DROP + k * BEAT / 2
    ch = prog[int(tk / (2 * BEAT)) % 4]
    m = ch[0] + 24 + arp_pat[k % 8] - (0 if arp_pat[k % 8] in (0, 7, 12) else 0)
    n = int(BEAT / 2 * SR)
    s = saw(note(m), n, detune=(-0.004, 0.004)) * env(n, 0.003, 0.09)
    add(lowpass(s, 4200), tk, pan=0.35 if k % 2 else -0.35, gain=0.10)

# riser 3.4 -> 5.0 (noise sweep + pitch rise)
n = int(1.6 * SR); t = t_(n)
nz = rng.standard_normal(n)
cut = 400 + (t / t[-1]) ** 2 * 9000
y = np.zeros(n); s = 0.0
for i in range(n):
    a = np.exp(-2 * np.pi * cut[i] / SR); s = (1 - a) * nz[i] + a * s; y[i] = s
y *= (t / t[-1]) ** 1.5
f = 200 + 1200 * (t / t[-1]) ** 2
y += 0.25 * np.sin(2 * np.pi * np.cumsum(f) / SR) * (t / t[-1]) ** 2
add(y * 0.8, 3.4, gain=0.5)

# impacts
def impact():
    n = int(1.6 * SR); t = t_(n)
    boom = np.sin(2 * np.pi * np.cumsum(38 + 60 * np.exp(-t * 8)) / SR) * np.exp(-t * 2.5)
    nz = lowpass(rng.standard_normal(n), 3000) * np.exp(-t * 6)
    return np.tanh(1.5 * boom + 0.6 * nz)
add(impact(), 5.0, gain=0.7)
add(impact(), 18.0, gain=0.75)
add(impact(), 19.35, gain=0.4)
# final sustained chord tail
n = int(2.0 * SR)
tail = sum(saw(note(m + 12), n, detune=(-0.006, 0, 0.007)) for m in [48, 52, 55, 60]) / 4
tail = lowpass(tail * env(n, 0.01, 0.8), 2200)
add(tail, 21.0, gain=0.3)

# whooshes at cuts
def whoosh(d=0.35):
    n = int(d * SR); t = t_(n)
    nz = rng.standard_normal(n)
    cut = 600 + 5000 * np.sin(np.pi * t / t[-1])
    y = np.zeros(n); s = 0.0
    for i in range(n):
        a = np.exp(-2 * np.pi * cut[i] / SR); s = (1 - a) * nz[i] + a * s; y[i] = s
    return y * np.sin(np.pi * t / t[-1]) ** 2
for tc in [3.0, 8.0, 11.0, 12.0, 13.0, 14.0, 16.0]:
    add(whoosh(), tc - 0.18, pan=0.0, gain=0.35)
# UI "pop" ticks for text pops
def tick(f=1800):
    n = int(0.08 * SR); t = t_(n)
    return np.sin(2 * np.pi * f * t) * np.exp(-t * 60)
for tp in [0.7, 3.3, 5.75, 8.1, 8.55, 11.05, 12.05, 13.05, 14.2, 18.65, 19.25]:
    add(tick(), tp, gain=0.12)

mix = np.stack([L, R], 1)
mix /= np.max(np.abs(mix)) + 1e-9
mix = np.tanh(mix * 1.3) / np.tanh(1.3) * 0.89
fade = np.ones(N); fl = int(0.6 * SR); fade[-fl:] = np.linspace(1, 0, fl)
mix *= fade[:, None]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "music.wav")
with wave.open(out, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype(np.int16).tobytes())
print("wrote", out)
