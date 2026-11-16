#!/usr/bin/env python3
"""Render the 20s CelcomDigi Fibre TikTok ad (1080x1920, 30fps) frame by frame.

Photographic scenes come from AI stills in ../assets; all typography, panels,
WiFi waves, particles, camera moves and transitions are drawn here so every
promotional line is pixel-accurate.  Frames are piped straight into ffmpeg.
"""
import math, os, random, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A = lambda p: os.path.join(ROOT, "assets", p)
W, H, FPS, DUR = 1080, 1920, 30, 22.0
NF = int(DUR * FPS)

BLUE = (12, 46, 170); DEEP = (5, 20, 90); YEL = (255, 212, 0); CYAN = (70, 200, 255)
WHITE = (255, 255, 255); NAVY = (8, 22, 80)

def F(w, italic=False, size=80):
    return ImageFont.truetype(A(f"p-{w}-{'italic' if italic else 'normal'}.ttf"), size)

# ---------------------------------------------------------------- easing
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def prog(t, t0, d): return clamp((t - t0) / d)
def ease_out(x): return 1 - (1 - x) ** 3
def ease_io(x): return x * x * (3 - 2 * x)
def back(x, s=1.9):
    x -= 1
    return x * x * ((s + 1) * x + s) + 1

# ---------------------------------------------------------------- images
def load_photo(name, grade=True):
    im = Image.open(A(name)).convert("RGB")
    im = im.resize((1215, int(1215 * im.height / im.width)), Image.LANCZOS)  # ~12% overscan
    if grade:  # gentle brand grade: lift blues, add contrast
        a = np.asarray(im).astype(np.float32) / 255
        a = np.clip((a - 0.5) * 1.06 + 0.5, 0, 1)
        a[..., 2] = np.clip(a[..., 2] * 1.05 + 0.01, 0, 1)
        im = Image.fromarray((a * 255).astype(np.uint8))
    return im

def camera(im, zoom, cx=0.5, cy=0.5, dx=0.0, dy=0.0):
    """Crop a 9:16 window of size W/zoom around focal point (cx,cy) of the overscanned still."""
    iw, ih = im.size
    base = min(iw / W, ih / H)
    cw, ch = W * base / zoom, H * base / zoom
    x = clamp(cx * iw - cw / 2 + dx * iw, 0, iw - cw)
    y = clamp(cy * ih - ch / 2 + dy * ih, 0, ih - ch)
    return im.resize((W, H), Image.BILINEAR, box=(x, y, x + cw, y + ch))

def vignette():
    y, x = np.ogrid[:H, :W]
    d = np.sqrt(((x - W / 2) / (W * 0.75)) ** 2 + ((y - H / 2) / (H * 0.72)) ** 2)
    v = np.clip(1 - (d - 0.55) * 0.9, 0.45, 1)
    return v[..., None].astype(np.float32)
VIG = vignette()

def bottom_shade(strength=0.75, start=0.45):
    g = np.linspace(0, 1, H)
    g = np.clip((g - start) / (1 - start), 0, 1) ** 1.4 * strength
    return g[:, None, None].astype(np.float32)
SHADE = bottom_shade()

def grade_frame(fr, shade=True):
    a = np.asarray(fr).astype(np.float32)
    a *= VIG
    if shade:
        a = a * (1 - SHADE) + np.array(DEEP, np.float32) * SHADE * 0.6
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))

# ---------------------------------------------------------------- text helpers
def text_img(txt, font, fill=WHITE, stroke=0, stroke_fill=NAVY, shadow=True, glow=None):
    l, t, r, b = font.getbbox(txt, stroke_width=stroke)
    pad = 40
    w, h = r - l + pad * 2, b - t + pad * 2
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if shadow:
        sh = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        ImageDraw.Draw(sh).text((pad - l + 6, pad - t + 10), txt, font=font, fill=(0, 0, 30, 170),
                                stroke_width=stroke, stroke_fill=(0, 0, 30, 170))
        im = Image.alpha_composite(im, sh.filter(ImageFilter.GaussianBlur(9)))
        d = ImageDraw.Draw(im)
    if glow:
        gl = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        ImageDraw.Draw(gl).text((pad - l, pad - t), txt, font=font, fill=glow + (255,), stroke_width=stroke + 6)
        im = Image.alpha_composite(im, gl.filter(ImageFilter.GaussianBlur(16)))
        d = ImageDraw.Draw(im)
    d.text((pad - l, pad - t), txt, font=font, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)
    return im

def pill_img(txt, font, bg=YEL, fg=NAVY, padx=44, pady=22, radius=None, skew=0.0, glow=True):
    l, t, r, b = font.getbbox(txt)
    tw, th = r - l, b - t
    w, h = tw + padx * 2, th + pady * 2
    m = 40
    im = Image.new("RGBA", (w + m * 2, h + m * 2), (0, 0, 0, 0))
    if glow:
        g = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ImageDraw.Draw(g).rounded_rectangle((m, m, m + w, m + h), radius or h // 2, fill=bg + (200,))
        im = Image.alpha_composite(im, g.filter(ImageFilter.GaussianBlur(18)))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((m, m, m + w, m + h), radius or h // 2, fill=bg)
    d.text((m + padx - l, m + pady - t), txt, font=font, fill=fg)
    if skew:
        im = im.transform(im.size, Image.AFFINE, (1, skew, -skew * im.height / 2, 0, 1, 0), Image.BICUBIC)
    return im

def place(canvas, el, cx, cy, scale=1.0, alpha=1.0, rot=0.0):
    if alpha <= 0.003 or scale <= 0.01: return
    if abs(scale - 1) > 1e-3:
        el = el.resize((max(1, int(el.width * scale)), max(1, int(el.height * scale))), Image.BICUBIC)
    if rot:
        el = el.rotate(rot, Image.BICUBIC, expand=True)
    if alpha < 1:
        el = el.copy(); el.putalpha(el.getchannel("A").point(lambda v: int(v * alpha)))
    canvas.alpha_composite(el, (int(cx - el.width / 2), int(cy - el.height / 2)))

def pop(canvas, el, cx, cy, t, t0, d=0.45, out_t=None):
    p = prog(t, t0, d)
    if p <= 0: return
    s = back(p) if p < 1 else 1
    a = clamp(p * 2.5)
    if out_t is not None and t > out_t:
        q = prog(t, out_t, 0.2); a *= 1 - q; s *= 1 + 0.15 * q
    place(canvas, el, cx, cy, scale=max(0.01, s), alpha=a)

def slide(canvas, el, cx, cy, t, t0, d=0.4, frm=(0, 80), out_t=None):
    p = prog(t, t0, d)
    if p <= 0: return
    e = ease_out(p)
    a = clamp(p * 2)
    x, y = cx + frm[0] * (1 - e), cy + frm[1] * (1 - e)
    if out_t is not None and t > out_t:
        a *= 1 - prog(t, out_t, 0.2)
    place(canvas, el, x, y, alpha=a)

# ---------------------------------------------------------------- fx layers
def wifi_rings(canvas, cx, cy, t, color=CYAN, n=4, maxr=900, speed=0.9, width=10, alpha=0.9):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for i in range(n):
        ph = (t * speed + i / n) % 1.0
        r = 60 + ph * maxr
        a = int(255 * alpha * (1 - ph) ** 1.3)
        d.ellipse((cx - r, cy - r * 0.38, cx + r, cy + r * 0.38), outline=color + (a,), width=width)
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(3)))
    canvas.alpha_composite(layer)

def wifi_arcs(canvas, cx, cy, t, t0, size=1.0, color=CYAN):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for i in range(3):
        p = prog(t, t0 + i * 0.12, 0.35)
        if p <= 0: continue
        r = (90 + i * 85) * size
        pulse = 0.75 + 0.25 * math.sin((t - t0) * 6 - i)
        a = int(255 * p * pulse)
        d.arc((cx - r, cy - r, cx + r, cy + r), 225, 315, fill=color + (a,), width=int(26 * size))
    p = prog(t, t0, 0.3)
    if p > 0:
        rr = 26 * size
        d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=color + (int(255 * p),))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(14)))
    canvas.alpha_composite(layer)

random.seed(7)
PARTS = [(random.random(), random.random(), random.uniform(2, 7), random.uniform(0.02, 0.09),
          random.choice([CYAN, WHITE, YEL])) for _ in range(90)]
def particles(canvas, t, alpha=1.0):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    for (x, y, r, sp, c) in PARTS:
        yy = ((y - t * sp) % 1.0) * H
        xx = x * W + math.sin(t * 1.3 + y * 20) * 18
        a = int(200 * alpha * (0.5 + 0.5 * math.sin(t * 3 + x * 30)))
        d.ellipse((xx - r, yy - r, xx + r, yy + r), fill=c + (a,))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(1.5)))

def light_sweep(canvas, t, t0, d=0.7, alpha=0.55):
    p = prog(t, t0, d)
    if p <= 0 or p >= 1: return
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dr = ImageDraw.Draw(layer)
    x = -500 + p * (W + 1000)
    dr.polygon([(x, 0), (x + 180, 0), (x - 420, H), (x - 600, H)], fill=(255, 255, 255, int(255 * alpha)))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(40)))

def burst(canvas, cx, cy, t, t0, color=YEL, n=10, r0=70, r1=150, width=12):
    p = prog(t, t0, 0.35)
    if p <= 0: return
    fade = 1 - prog(t, t0 + 1.4, 0.3)
    if fade <= 0: return
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    wob = 1 + 0.08 * math.sin((t - t0) * 14)
    e = ease_out(p)
    for i in range(n):
        ang = -math.pi / 2 + (i - (n - 1) / 2) * (math.pi * 1.1 / n)
        a, b = r0 * wob, (r0 + (r1 - r0) * e) * wob
        d.line((cx + a * math.cos(ang), cy + a * math.sin(ang), cx + b * math.cos(ang), cy + b * math.sin(ang)),
               fill=color + (int(255 * fade),), width=width)
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(6)))
    canvas.alpha_composite(layer)

def check_icon(size=86):
    im = Image.new("RGBA", (size + 40, size + 40), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((20, 20, 20 + size, 20 + size), fill=YEL)
    s = size
    d.line([(20 + s * .26, 20 + s * .52), (20 + s * .43, 20 + s * .70), (20 + s * .76, 20 + s * .33)], fill=NAVY, width=int(s * .13), joint="curve")
    return im

def benefit_row(txt):
    f = F(800, True, 58)
    l, t, r, b = f.getbbox(txt)
    tw = r - l
    w, h = tw + 190, 130
    im = Image.new("RGBA", (w + 40, h + 40), (0, 0, 0, 0))
    g = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(g).rounded_rectangle((20, 20, 20 + w, 20 + h), 65, fill=CYAN + (150,))
    im = Image.alpha_composite(im, g.filter(ImageFilter.GaussianBlur(14)))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((20, 20, 20 + w, 20 + h), 65, fill=(10, 36, 140, 235), outline=CYAN + (255,), width=4)
    ci = check_icon(84)
    im.alpha_composite(ci, (20 + 12, 20 + (h - ci.height) // 2))
    d.text((20 + 140 - l, 20 + (h - (b - t)) // 2 - t), txt, font=f, fill=WHITE)
    return im

def plan_panel(speed):
    pw, ph = 900, 470
    m = 60
    im = Image.new("RGBA", (pw + m * 2, ph + m * 2), (0, 0, 0, 0))
    g = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(g).rounded_rectangle((m, m, m + pw, m + ph), 60, outline=CYAN + (255,), width=26)
    im = Image.alpha_composite(im, g.filter(ImageFilter.GaussianBlur(22)))
    d = ImageDraw.Draw(im)
    # body gradient
    body = Image.new("RGBA", (pw, ph))
    grad = np.linspace(0, 1, ph)[:, None]
    c0, c1 = np.array((28, 70, 215)), np.array((8, 26, 110))
    arr = (c0 * (1 - grad) + c1 * grad)[:, None, :].repeat(pw, 1)
    body = Image.fromarray(np.dstack([arr, np.full((ph, pw, 1), 245)]).astype(np.uint8), "RGBA")
    mask = Image.new("L", (pw, ph), 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, pw - 1, ph - 1), 60, fill=255)
    im.paste(body, (m, m), mask)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((m, m, m + pw, m + ph), 60, outline=(150, 225, 255, 255), width=5)
    f1 = F(900, True, 104)
    t1 = text_img(speed, f1, WHITE, shadow=True)
    im.alpha_composite(t1, (m + (pw - t1.width) // 2, m + 8))
    f2 = F(900, True, 150)
    t2 = text_img("RM0", f2, YEL, stroke=4, stroke_fill=(120, 80, 0), glow=(255, 190, 0))
    im.alpha_composite(t2, (m + (pw - t2.width) // 2, m + 118))
    p = pill_img("3 BULAN PERTAMA", F(800, True, 54), padx=46, pady=16, glow=False)
    im.alpha_composite(p, (m + (pw - p.width) // 2, m + ph - p.height + 6))
    return im

def wordmark(size=66):
    # Plain text wordmark (no logo artwork is reproduced)
    return text_img("CelcomDigi", F(700, False, size), WHITE, shadow=True)


def pin_icon(size=120):
    im = Image.new("RGBA", (size + 40, int(size * 1.35) + 40), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx, r = 20 + size / 2, size / 2
    d.ellipse((20, 20, 20 + size, 20 + size), fill=YEL)
    d.polygon([(cx - r * 0.72, 20 + r * 1.45), (cx + r * 0.72, 20 + r * 1.45), (cx, 20 + size * 1.35)], fill=YEL)
    d.ellipse((cx - r * 0.4, 20 + r - r * 0.4, cx + r * 0.4, 20 + r + r * 0.4), fill=NAVY)
    return im

def store_card():
    pw, ph, m = 960, 300, 50
    im = Image.new("RGBA", (pw + m * 2, ph + m * 2), (0, 0, 0, 0))
    g = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(g).rounded_rectangle((m, m, m + pw, m + ph), 50, outline=YEL + (255,), width=22)
    im = Image.alpha_composite(im, g.filter(ImageFilter.GaussianBlur(20)))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((m, m, m + pw, m + ph), 50, fill=(10, 34, 130, 240), outline=YEL, width=5)
    pin = pin_icon(112)
    im.alpha_composite(pin, (m + 30, m + (ph - pin.height) // 2))
    x0 = m + 190
    t1 = text_img("JEMPUT DATANG KE CELCOMDIGI STORE", F(800, True, 40), WHITE, shadow=False)
    im.alpha_composite(t1, (x0 - 40, m + 36))
    t2 = text_img("KUANTAN", F(900, True, 132), YEL, stroke=3, stroke_fill=(140, 90, 0), shadow=False)
    im.alpha_composite(t2, (x0 - 40, m + 96))
    return im

# ---------------------------------------------------------------- pre-build assets
print("loading assets…", file=sys.stderr)
P = {k: load_photo(v) for k, v in dict(s1="s1_hook.png", s2="s2_offer.png", fam="s5_family.png",
                                       game="s5_gaming.png", strm="s5_stream.png", rt="s6_router.png",
                                       s7="s7_cta.png").items()}
BG = load_photo("bg_brand.png", grade=False)

T = {}
T["s1a"] = text_img("MASIH MENGALAMI", F(900, True, 100), WHITE)
T["s1b"] = text_img("GANGGUAN", F(900, True, 124), WHITE)
T["s1c"] = pill_img("INTERNET?", F(900, True, 110), skew=-0.12)
T["s2a"] = text_img("ADA PROMOSI", F(900, True, 122), WHITE)
T["s2b"] = pill_img("MENARIK!", F(900, True, 132), skew=-0.12)
T["wm"] = wordmark(70)
T["wm_s"] = wordmark(54)
T["s3fibre"] = text_img("CelcomDigi Fibre", F(800, True, 84), WHITE)
T["s3perc"] = text_img("PERCUMA", F(900, True, 196), YEL, stroke=5, stroke_fill=(140, 90, 0), glow=(255, 180, 0))
T["s3bil"] = pill_img("BIL 3 BULAN!", F(900, True, 132), bg=YEL, fg=NAVY, skew=-0.12)
T["s3u1"] = text_img("UNTUK PELAN", F(700, True, 70), WHITE)
T["s3u2"] = text_img("300Mbps & 500Mbps", F(900, True, 92), WHITE, glow=CYAN)
T["p300"] = plan_panel("300Mbps")
T["p500"] = plan_panel("500Mbps")
T["s4h"] = text_img("PILIH PELAN ANDA", F(800, True, 66), WHITE, glow=CYAN)
T["b1"] = benefit_row("INTERNET LEBIH PANTAS")
T["b2"] = benefit_row("GAMING LEBIH LANCAR")
T["b3"] = benefit_row("STREAMING TANPA GANGGUAN")
T["s6a"] = text_img("POWERED BY", F(800, True, 74), WHITE, glow=CYAN)
T["s6b"] = text_img("WiFi 7", F(900, True, 230), WHITE, stroke=3, stroke_fill=(20, 120, 255), glow=CYAN)
T["s7a"] = text_img("JOM DAFTAR", F(900, True, 120), WHITE)
T["s7b"] = pill_img("CELCOMDIGI FIBRE", F(900, True, 92), skew=-0.12)
T["s7c"] = text_img("SEKARANG!", F(900, True, 130), YEL, stroke=4, stroke_fill=NAVY)
T["e1"] = text_img("CELCOMDIGI FIBRE", F(900, True, 90), WHITE, glow=CYAN)
T["e2"] = text_img("PERCUMA", F(900, True, 170), YEL, stroke=5, stroke_fill=(140, 90, 0), glow=(255, 180, 0))
T["e3"] = pill_img("BIL 3 BULAN", F(900, True, 118), skew=-0.12)
T["e4"] = text_img("300Mbps  |  500Mbps", F(800, True, 86), WHITE)
T["e5"] = pill_img("DAFTAR SEKARANG!", F(900, True, 78), bg=YEL, fg=NAVY, padx=64, pady=28)
T["store"] = store_card()
T["disc"] = text_img("Tertakluk kepada terma dan syarat.", F(500, False, 36), (220, 230, 255), shadow=False)

def brand_bg(t, zoom0=1.0, rate=0.03):
    fr = camera(BG, zoom0 + rate * t, 0.5, 0.5)
    a = np.asarray(fr).astype(np.float32)
    a *= 0.92 + 0.08 * math.sin(t * 2.2)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).convert("RGBA")

# ---------------------------------------------------------------- scenes
def scene1(t):  # 0–3  hook
    lt = t
    z = 1.0 + 0.09 * ease_io(clamp(lt / 3))
    shake = 0.004 * math.sin(lt * 9) + 0.003 * math.sin(lt * 15.7)
    fr = grade_frame(camera(P["s1"], z, 0.5, 0.50, shake, 0.002 * math.cos(lt * 11))).convert("RGBA")
    slide(fr, T["s1a"], W / 2, 175, lt, 0.25, frm=(-120, 0))
    slide(fr, T["s1b"], W / 2, 290, lt, 0.4, frm=(120, 0))
    pop(fr, T["s1c"], W / 2, 422, lt, 0.7)
    return fr

def scene2(t):  # 3–5  introduce
    lt = t - 3
    z = 1.04 + 0.12 * ease_io(clamp(lt / 2))
    fr = grade_frame(camera(P["s2"], z, 0.52, 0.34)).convert("RGBA")
    burst(fr, 845, 760, lt, 0.15, color=YEL, n=9, r0=80, r1=160)
    pop(fr, T["s2a"], W / 2, 1250, lt, 0.1)
    pop(fr, T["s2b"], W / 2, 1420, lt, 0.3)
    light_sweep(fr, lt, 1.1)
    return fr

def scene3(t):  # 5–8  main promo
    lt = t - 5
    fr = brand_bg(lt, 1.12, 0.03)
    wifi_rings(fr, W / 2, 1150, lt, n=4, maxr=950, speed=0.6, width=8, alpha=0.5)
    particles(fr, t)
    slide(fr, T["wm"], W / 2, 420, lt, 0.05, frm=(0, -60))
    slide(fr, T["s3fibre"], W / 2, 660, lt, 0.2, frm=(0, 60))
    pop(fr, T["s3perc"], W / 2, 850, lt, 0.4, d=0.5)
    pop(fr, T["s3bil"], W / 2, 1065, lt, 0.75, d=0.5)
    slide(fr, T["s3u1"], W / 2, 1270, lt, 1.2)
    slide(fr, T["s3u2"], W / 2, 1380, lt, 1.35)
    light_sweep(fr, lt, 1.0, d=0.8, alpha=0.35)
    return fr

def scene4(t):  # 8–11  plans
    lt = t - 8
    fr = brand_bg(lt + 3, 1.12, 0.03)
    particles(fr, t)
    slide(fr, T["s4h"], W / 2, 300, lt, 0.0, frm=(0, -50))
    bob = 8 * math.sin(lt * 2.4)
    slide(fr, T["p300"], W / 2, 690 + bob, lt, 0.1, d=0.5, frm=(-W, 0))
    slide(fr, T["p500"], W / 2, 1250 - bob, lt, 0.55, d=0.5, frm=(W, 0))
    light_sweep(fr, lt, 1.3, d=0.8, alpha=0.3)
    return fr

def scene5(t):  # 11–14  lifestyle
    lt = t - 11
    i = min(2, int(lt))
    sub = lt - i
    key, cx, cy = [("fam", 0.5, 0.48), ("game", 0.62, 0.40), ("strm", 0.45, 0.55)][i]
    z = 1.18 - 0.12 * ease_out(clamp(sub / 1.0))  # punch-in zoom out
    fr = grade_frame(camera(P[key], z, cx, cy)).convert("RGBA")
    # quick white flash on each cut
    if sub < 0.1 and i > 0:
        fr = Image.blend(fr, Image.new("RGBA", (W, H), (255, 255, 255, 255)), 0.6 * (1 - sub / 0.1))
    rows = [T["b1"], T["b2"], T["b3"]]
    for k in range(3):
        slide(fr, rows[k], W / 2, 1080 + k * 165, lt, k * 1.0 + 0.05, d=0.35, frm=(-260, 0))
    return fr

def scene6(t):  # 14–16  WiFi 7 router
    lt = t - 14
    z = 1.05 + 0.10 * ease_io(clamp(lt / 2))
    fr = grade_frame(camera(P["rt"], z, 0.5, 0.60), shade=False).convert("RGBA")
    wifi_rings(fr, W / 2, 1440, lt, n=5, maxr=1100, speed=0.9, width=9, alpha=0.8)
    wifi_arcs(fr, W / 2, 830, lt, 0.1, size=0.62)
    slide(fr, T["s6a"], W / 2, 330, lt, 0.05, frm=(0, -40))
    pop(fr, T["s6b"], W / 2, 520, lt, 0.2, d=0.5)
    light_sweep(fr, lt, 0.9, d=0.7, alpha=0.3)
    return fr

def scene7(t):  # 16–18  CTA
    lt = t - 16
    z = 1.02 + 0.10 * ease_io(clamp(lt / 2))
    fr = grade_frame(camera(P["s7"], z, 0.5, 0.36)).convert("RGBA")
    pop(fr, T["s7a"], W / 2, 1290, lt, 0.1)
    pop(fr, T["s7b"], W / 2, 1440, lt, 0.3)
    pop(fr, T["s7c"], W / 2, 1590, lt, 0.5)
    return fr

def scene8(t):  # 18–22  end card + store
    lt = t - 18
    fr = brand_bg(lt + 6, 1.05, 0.02)
    wifi_rings(fr, W / 2, 1000, lt, n=4, maxr=950, speed=0.6, width=8, alpha=0.45)
    particles(fr, t)
    slide(fr, T["wm"], W / 2, 250, lt, 0.0, frm=(0, -50))
    slide(fr, T["e1"], W / 2, 430, lt, 0.1)
    pop(fr, T["e2"], W / 2, 610, lt, 0.2)
    pop(fr, T["e3"], W / 2, 795, lt, 0.35)
    slide(fr, T["e4"], W / 2, 955, lt, 0.5)
    p = prog(lt, 0.65, 0.45)
    if p > 0:
        s = (back(p) if p < 1 else 1) * (1 + 0.045 * math.sin(max(0, lt - 1.1) * 7))
        place(fr, T["e5"], W / 2, 1140, scale=s, alpha=clamp(p * 2))
    # store card pops in with the store voice-over
    p = prog(lt, 1.2, 0.5)
    if p > 0:
        s = (back(p) if p < 1 else 1) * (1 + 0.02 * math.sin(max(0, lt - 1.7) * 5))
        place(fr, T["store"], W / 2, 1400, scale=s, alpha=clamp(p * 2))
    slide(fr, T["disc"], W / 2, 1625, lt, 1.4, frm=(0, 20))
    light_sweep(fr, lt, 1.2, d=0.7, alpha=0.3)
    light_sweep(fr, lt, 2.6, d=0.7, alpha=0.25)
    return fr

SCENES = [(0, 3, scene1), (3, 5, scene2), (5, 8, scene3), (8, 11, scene4),
          (11, 14, scene5), (14, 16, scene6), (16, 18, scene7), (18, 22.01, scene8)]

def render_at(t):
    for a, b, fn in SCENES:
        if a <= t < b:
            return fn(t), a, b
    return SCENES[-1][2](t), 18, 22

XF = 0.22  # transition length
FLASH_AT = {5.0, 18.0, 14.0}
def frame(n):
    t = n / FPS
    fr, a, b = render_at(t)
    # incoming crossfade + zoom-whoosh from the previous scene
    if a > 0 and t - a < XF:
        p = (t - a) / XF
        prev, _, _ = render_at(a - 1e-3)
        s = 1 + 0.12 * p
        pz = prev.resize((int(W * s), int(H * s)), Image.BILINEAR)
        pz = pz.crop(((pz.width - W) // 2, (pz.height - H) // 2, (pz.width - W) // 2 + W, (pz.height - H) // 2 + H))
        fr = Image.blend(pz.convert("RGBA"), fr, ease_io(p))
        if a in FLASH_AT:
            fr = Image.blend(fr, Image.new("RGBA", (W, H), (255, 255, 255, 255)), 0.85 * (1 - p))
    # final fade
    return fr.convert("RGB")

def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "build", "video_silent.mp4")
    only = os.environ.get("STILLS")
    if only:  # debug: dump selected frames
        for s in only.split(","):
            frame(int(float(s) * FPS)).save(os.path.join(ROOT, "build", f"still_{s}.jpg"), quality=88)
        return
    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                           "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "medium",
                           "-crf", "17", "-pix_fmt", "yuv420p", out], stdin=subprocess.PIPE)
    for n in range(NF):
        ff.stdin.write(frame(n).tobytes())
        if n % 30 == 0: print(f"frame {n}/{NF}", file=sys.stderr)
    ff.stdin.close(); ff.wait()

if __name__ == "__main__":
    main()
