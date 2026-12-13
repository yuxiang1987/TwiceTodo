"""Generate a studio-grade 128 BPM stereo electronic launch soundtrack for TwiceTodo Promo v3."""

import math
import pathlib
import wave
import numpy as np

SR = 48000
BPM = 128.0
BEAT = 60.0 / BPM        # 0.46875s
BAR = BEAT * 4.0         # 1.87500s
DURATION = 21.0
N = int(SR * DURATION)

rng = np.random.default_rng(42)
L = np.zeros(N, dtype=np.float64)
R = np.zeros(N, dtype=np.float64)


def add_stereo(buf_l: np.ndarray, buf_r: np.ndarray, start_s: float) -> None:
    i0 = int(round(start_s * SR))
    if i0 >= N:
        return
    ln = min(len(buf_l), N - i0)
    if ln <= 0:
        return
    L[i0 : i0 + ln] += buf_l[:ln]
    R[i0 : i0 + ln] += buf_r[:ln]


def add_mono(sig: np.ndarray, start_s: float, pan: float = 0.0) -> None:
    gl = math.cos((pan + 1.0) * math.pi / 4.0)
    gr = math.sin((pan + 1.0) * math.pi / 4.0)
    add_stereo(sig * gl, sig * gr, start_s)


def midi_hz(m: float) -> float:
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def make_kick() -> np.ndarray:
    d = 0.34
    t = np.arange(int(SR * d)) / SR
    # Pitch sweep 168Hz -> 44Hz
    freq = 44.0 + 124.0 * np.exp(-t * 34.0)
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    body = np.sin(phase) * np.exp(-t * 9.5)
    # Punchy click transient
    click = np.sin(2.0 * np.pi * 1900.0 * t) * np.exp(-t * 160.0) * 0.35
    sig = np.tanh((body + click) * 1.45) * 0.62
    return sig


def make_snare() -> np.ndarray:
    d = 0.22
    t = np.arange(int(SR * d)) / SR
    noise = rng.standard_normal(len(t))
    # Band-ish crispness via simple diff + smoothing
    hp = noise - np.concatenate([[0.0], noise[:-1]]) * 0.72
    body = np.sin(2.0 * np.pi * (185.0 * np.exp(-t * 14.0)) * t) * np.exp(-t * 24.0) * 0.42
    env = np.exp(-t * 18.0)
    clap_snap = (np.exp(-((t - 0.012) / 0.008) ** 2) * 0.5 + 1.0)
    sig = (hp * env * clap_snap * 0.34 + body) * 0.72
    return np.tanh(sig * 1.2)


def make_hat(open_hat: bool = False) -> np.ndarray:
    d = 0.14 if open_hat else 0.055
    t = np.arange(int(SR * d)) / SR
    noise = rng.standard_normal(len(t))
    # High-pass metallic sheen
    hp = noise - np.concatenate([[0.0], noise[:-1]]) * 0.88
    decay = 16.0 if open_hat else 58.0
    return hp * np.exp(-t * decay) * (0.14 if open_hat else 0.11)


def make_pluck(midi_note: float, dur: float = 0.28, bright: float = 1.0) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    f = midi_hz(midi_note)
    # Rich harmonic pluck (saw-like filtered harmonics)
    sig = np.zeros_like(t)
    for k in range(1, 7):
        harm_env = np.exp(-t * (6.0 + k * (4.5 / max(0.3, bright))))
        sig += (1.0 / k) * np.sin(2.0 * np.pi * f * k * t) * harm_env
    attack = np.minimum(1.0, t / 0.004)
    return sig * attack * 0.14


def make_sub_impact() -> np.ndarray:
    d = 1.35
    t = np.arange(int(SR * d)) / SR
    freq = 36.0 + 78.0 * np.exp(-t * 5.2)
    phase = 2.0 * np.pi * np.cumsum(freq) / SR
    sub = np.sin(phase) * np.exp(-t * 2.4) * 0.55
    boom_noise = rng.standard_normal(len(t))
    # Smooth lowpass via moving avg
    kern = np.ones(48) / 48.0
    lp = np.convolve(boom_noise, kern, mode="same") * np.exp(-t * 4.5) * 0.30
    return np.tanh((sub + lp) * 1.3) * 0.78


def make_riser(dur: float) -> np.ndarray:
    t = np.arange(int(SR * dur)) / SR
    p = t / dur
    noise = rng.standard_normal(len(t))
    # Rising tonal shimmer + noise swell
    freq = 220.0 * (2.0 ** (p * 2.4))
    tone = np.sin(2.0 * np.pi * np.cumsum(freq) / SR) * 0.16
    env = (p ** 2.6) * np.minimum(1.0, (dur - t) / 0.015)
    hp = noise - np.concatenate([[0.0], noise[:-1]]) * 0.82
    return (hp * 0.22 + tone) * env * 0.85


# 1. Chord progression (F minor 9 -> Db maj7 -> Ab maj7 -> Eb sus4) across Bars 1..11
chords = [
    [53, 60, 63, 67, 72],  # Fm9
    [49, 56, 60, 63, 68],  # Dbmaj7
    [56, 63, 67, 70, 75],  # Abmaj7
    [51, 58, 63, 65, 70],  # Ebsus4
]
bass_roots = [41, 37, 44, 39]  # F2, Db2, Ab2, Eb2

t_all = np.arange(N) / SR

# Build sidechain ducking envelope (pumps hard on every beat from Bar 3 = 3.75s to Bar 11 = 18.75s)
sidechain = np.ones(N, dtype=np.float64)
for b in range(8, 40):  # beats 8..39 (3.75s to 18.75s)
    bt = b * BEAT
    i0 = int(round(bt * SR))
    duck_len = int(SR * 0.24)
    i1 = min(N, i0 + duck_len)
    dt = np.arange(i1 - i0) / SR
    env = 0.22 + 0.78 * (1.0 - np.exp(-dt * 15.0))
    sidechain[i0:i1] = np.minimum(sidechain[i0:i1], env)

# 2. Warm Stereo Synth Pad + Deep Sub Bass per bar
pad_l = np.zeros(N, dtype=np.float64)
pad_r = np.zeros(N, dtype=np.float64)
bass = np.zeros(N, dtype=np.float64)

for bar_idx in range(11):
    bs = bar_idx * BAR
    be = min(DURATION, (bar_idx + 1) * BAR)
    i0, i1 = int(round(bs * SR)), int(round(be * SR))
    if i1 <= i0:
        continue
    t_seg = np.arange(i1 - i0) / SR
    chord = chords[bar_idx % 4]
    root = bass_roots[bar_idx % 4]

    # Soft bar crossfade
    fade = np.minimum(1.0, t_seg / 0.06) * np.minimum(1.0, (t_seg[-1] - t_seg + 1e-6) / 0.08)
    bar_gain = 0.45 if bar_idx < 2 else (0.72 if bar_idx == 10 else 0.95)

    for idx_n, m in enumerate(chord):
        f = midi_hz(m)
        det = 1.0 + (0.0028 if idx_n % 2 == 0 else -0.0028)
        s_l = (np.sin(2.0 * np.pi * f * t_seg) + 0.25 * np.sin(2.0 * np.pi * f * 2 * t_seg)) * 0.065
        s_r = (np.sin(2.0 * np.pi * f * det * t_seg) + 0.25 * np.sin(2.0 * np.pi * f * det * 2 * t_seg)) * 0.065
        pad_l[i0:i1] += s_l * fade * bar_gain
        pad_r[i0:i1] += s_r * fade * bar_gain

    if 2 <= bar_idx < 10:
        fb = midi_hz(root)
        b_sig = (np.sin(2.0 * np.pi * fb * t_seg) + 0.35 * np.sin(2.0 * np.pi * fb * 2 * t_seg)) * 0.26
        bass[i0:i1] += b_sig * fade

L += (pad_l + bass) * sidechain
R += (pad_r + bass) * sidechain

# 3. 16th-note Tech Arpeggio Plucks (intro soft -> drop bright -> Bar 5 blue octave up!)
arp_patterns = [
    [60, 63, 67, 72, 67, 63, 70, 67],
    [56, 60, 63, 68, 63, 60, 67, 63],
    [63, 67, 70, 75, 70, 67, 72, 70],
    [58, 63, 65, 70, 65, 63, 68, 65],
]
step = BEAT / 2.0  # 8th note crisp rhythmic pulse
for bar_idx in range(10):
    pat = arp_patterns[bar_idx % 4]
    octave_shift = 12 if bar_idx in (4, 5, 8, 9) else 0
    bright = 0.45 if bar_idx < 2 else (1.35 if bar_idx in (4, 5, 9) else 1.0)
    vol = 0.52 if bar_idx < 2 else 0.92
    for s_idx in range(8):
        st = bar_idx * BAR + s_idx * step
        note = pat[s_idx % len(pat)] + octave_shift
        pan = -0.35 if s_idx % 2 == 0 else 0.35
        add_mono(make_pluck(note, dur=0.26, bright=bright) * vol, st, pan=pan)

# 4. Drums: Kick + Snare/Clap + Swinging 16th Hi-Hats (Bars 3..10 = 3.75s..18.75s)
kick = make_kick()
snare = make_snare()
hat_c = make_hat(False)
hat_o = make_hat(True)

for bar_idx in range(2, 10):
    bs = bar_idx * BAR
    for beat_in_bar in range(4):
        bt = bs + beat_in_bar * BEAT
        add_mono(kick, bt, pan=0.0)
        if beat_in_bar in (1, 3):
            add_mono(snare, bt, pan=0.05)
        # 16th hi-hats with upbeat open hat
        for sub in range(4):
            ht = bt + sub * (BEAT / 4.0)
            if sub == 2:
                add_mono(hat_o * 0.85, ht, pan=-0.22)
            elif sub in (0, 3):
                add_mono(hat_c * (0.9 if sub == 0 else 0.6), ht, pan=0.18)

    # Extra snare roll on Bar 10 (16.875s..18.75s rapid montage build-up!)
    if bar_idx == 9:
        for k in range(8):
            st = bs + k * (BEAT / 2.0)
            add_mono(snare * (0.45 + 0.08 * k), st, pan=-0.1 + 0.03 * k)

# 5. Risers & Sub-Drop Impacts (aligned to exact beat drops!)
add_mono(make_riser(0.9375), 3.75 - 0.9375, pan=0.0)       # Pre-drop riser -> 3.75s
add_mono(make_sub_impact(), 3.75, pan=0.0)                 # Bar 3 MASSIVE DROP
add_mono(make_sub_impact() * 0.75, 7.50, pan=0.0)          # Bar 5 Blue shift hit
add_mono(make_sub_impact() * 0.70, 11.25, pan=0.0)         # Bar 7 Explode hit
add_mono(make_sub_impact() * 0.90, 18.75, pan=0.0)         # Bar 11 Outro brand stamp

# Outro gentle fade out (19.6s -> 21.0s)
fade_i0 = int(19.6 * SR)
fade_curve = np.linspace(1.0, 0.0, N - fade_i0) ** 1.6
L[fade_i0:] *= fade_curve
R[fade_i0:] *= fade_curve

# Soft mastering limiter
peak = max(np.max(np.abs(L)), np.max(np.abs(R)), 1e-6)
L = np.tanh((L / peak) * 1.15) * 0.86
R = np.tanh((R / peak) * 1.15) * 0.86

out_path = pathlib.Path(r"E:\work\code\todolist\todolist\website\video\bgm-v3.wav")
interleaved = np.empty(N * 2, dtype=np.int16)
interleaved[0::2] = np.clip(L * 32767.0, -32768, 32767).astype(np.int16)
interleaved[1::2] = np.clip(R * 32767.0, -32768, 32767).astype(np.int16)

with wave.open(str(out_path), "wb") as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(interleaved.tobytes())

print(f"OK: Generated 128 BPM stereo launch BGM -> {out_path} ({out_path.stat().st_size} bytes)")
