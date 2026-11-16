# haizad-claude-video

## CelcomDigi Fibre – TikTok ad (22s, 9:16, 1080x1920)

Final video: `output/CelcomDigi_Fibre_TikTok_22s.mp4`

| Time | Scene |
|---|---|
| 0–3s | Hook – "MASIH MENGALAMI GANGGUAN INTERNET?" |
| 3–5s | "ADA PROMOSI MENARIK!" |
| 5–8s | PERCUMA BIL 3 BULAN! – untuk pelan 300Mbps & 500Mbps |
| 8–11s | Plan panels 300Mbps / 500Mbps – RM0, 3 bulan pertama |
| 11–14s | Lifestyle: family / gaming / 4K streaming + benefits |
| 14–16s | Powered by WiFi 7 router |
| 16–18s | CTA – "Jom daftar CelcomDigi Fibre sekarang!" |
| 18–22s | End card + "Jemput datang ke CelcomDigi Store Kuantan" + "Tertakluk kepada terma dan syarat." |

### Rebuild
```
python3 build/render.py build/video_silent.mp4   # frames -> silent video
python3 build/music.py                           # original synthesized music bed + SFX
# then mix assets/vo.mp3 + build/music.wav and mux (see commit history for ffmpeg command)
```
- Voice-over = `assets/vo_hook.mp3` (0.3s, hook line) + `assets/vo.mp3` from 2.1s onward (at 2.4s)
- `assets/` – actor reference crop, AI-generated scene stills, Malay voice-over, Poppins fonts (OFL)
- All on-screen text, panels and motion graphics are rendered in code so copy is exact.
