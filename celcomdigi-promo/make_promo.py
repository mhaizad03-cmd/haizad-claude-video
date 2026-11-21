"""Build the CelcomDigi Postpaid 5G 100 promo: 6 text-overlay posters + a 30s static 9:16 MP4.

Run from this folder:  python3 make_promo.py
Inputs:  assets/frames/scene1..6.png  (Runway key frames, no text)
Outputs: out/scene1..6.png (1080x1920 with text) and out/celcomdigi-postpaid5g100.mp4
"""
import os
import subprocess
from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 1920
BLUE = (16, 40, 160)
NAVY = (10, 24, 96)
YELLOW = (255, 214, 0)
WHITE = (255, 255, 255)
F_XB = "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf"
F_B = "/usr/share/fonts/opentype/inter/Inter-Bold.otf"

# (seconds, list of text boxes). Box: (text, font, size, fg, bg, y, rotate)
SCENES = [
    (4, [("Nak telefon baru?", F_XB, 92, WHITE, BLUE, 1180, -4),
         ("Jangan beli dulu!", F_XB, 100, NAVY, YELLOW, 1340, -4)]),
    (4, [("CELCOMDIGI POSTPAID 5G 100", F_XB, 58, WHITE, BLUE, 1180, 0),
         ("RM100 / bulan", F_XB, 120, NAVY, YELLOW, 1300, 0),
         ("Unlimited 5G/4G Internet", F_B, 56, WHITE, NAVY, 1490, 0)]),
    (5, [("Unlimited 5G/4G Internet", F_B, 60, NAVY, WHITE, 1180, 0),
         ("Panggilan Tanpa Had", F_B, 60, NAVY, WHITE, 1330, 0),
         ("Viu Premium Access", F_B, 60, NAVY, YELLOW, 1480, 0)]),
    (6, [("Pilihan Telefon", F_XB, 80, WHITE, BLUE, 140, -3),
         ("PERCUMA!", F_XB, 130, NAVY, YELLOW, 280, -3),
         ("Redmi Note 17 5G  |  HONOR 600S 5G", F_B, 50, WHITE, NAVY, 1700, 0)]),
    (5, [("Memang berbaloi!", F_XB, 96, NAVY, YELLOW, 160, -3),
         ("untuk anda yang mencari telefon baru", F_B, 46, WHITE, BLUE, 330, -3)]),
    (6, [("CELCOMDIGI POSTPAID 5G 100", F_XB, 58, WHITE, BLUE, 1240, 0),
         ("RM100/bulan + TELEFON PERCUMA", F_XB, 58, NAVY, YELLOW, 1360, 0),
         ("Redmi Note 17 5G  |  HONOR 600S 5G", F_B, 48, WHITE, NAVY, 1480, 0),
         ("JOM LANGGAN SEKARANG!", F_XB, 86, NAVY, YELLOW, 1610, -3),
         ("CelcomDigi Kuantan", F_B, 50, WHITE, BLUE, 1780, 0)]),
]


def cover(im):
    """Scale and centre-crop to exactly 1080x1920."""
    s = max(W / im.width, H / im.height)
    im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
    x, y = (im.width - W) // 2, (im.height - H) // 2
    return im.crop((x, y, x + W, y + H))


def label(text, font_path, size, fg, bg, rotate):
    font = ImageFont.truetype(font_path, size)
    l, t, r, b = font.getbbox(text)
    px, py = int(size * 0.45), int(size * 0.28)
    w, h = r - l + 2 * px, b - t + 2 * py
    tile = Image.new("RGBA", (w + 16, h + 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(tile)
    d.rounded_rectangle((10, 10, w + 10, h + 10), radius=int(size * 0.35), fill=(0, 0, 0, 90))  # shadow
    d.rounded_rectangle((2, 2, w + 2, h + 2), radius=int(size * 0.35), fill=bg + (255,))
    d.text((2 + px - l, 2 + py - t), text, font=font, fill=fg)
    return tile.rotate(rotate, expand=True, resample=Image.BICUBIC) if rotate else tile


def main():
    os.makedirs("out", exist_ok=True)
    listfile = []
    for i, (secs, boxes) in enumerate(SCENES, 1):
        im = cover(Image.open(f"assets/frames/scene{i}.png").convert("RGB")).convert("RGBA")
        for text, fp, size, fg, bg, y, rot in boxes:
            tile = label(text, fp, size, fg, bg, rot)
            tile = tile if tile.width <= W - 60 else tile.resize(
                (W - 60, round(tile.height * (W - 60) / tile.width)), Image.LANCZOS)
            im.alpha_composite(tile, ((W - tile.width) // 2, y))
        path = f"out/scene{i}.png"
        im.convert("RGB").save(path)
        listfile.append((path, secs))

    # Static frames, 30 fps, short 0.3s fades between scenes; total 30s.
    inputs, filters = [], []
    for n, (p, secs) in enumerate(listfile):
        inputs += ["-loop", "1", "-t", str(secs), "-i", p]
        fade = f"fade=t=in:st=0:d=0.3," if n else ""
        filters.append(f"[{n}:v]fps=30,format=yuv420p,{fade}fade=t=out:st={secs - 0.3}:d=0.3[v{n}]")
    filters.append("".join(f"[v{n}]" for n in range(len(listfile))) + f"concat=n={len(listfile)}:v=1:a=0[v]")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(filters),
                    "-map", "[v]", "-c:v", "libx264", "-crf", "18", "-r", "30", "-movflags", "+faststart",
                    "out/celcomdigi-postpaid5g100.mp4"], check=True)
    print("done")


if __name__ == "__main__":
    main()
