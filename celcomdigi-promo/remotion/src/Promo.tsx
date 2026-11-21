import React from "react";
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import durations from "./durations.json";

// CelcomDigi Postpaid 5G 100 + free phone, 9:16, 30fps.
// Each scene lasts as long as its Malay voice line plus a little air.

const FPS = 30;
const LEAD = 0.15; // seconds of silence before the voice starts
const TAIL = 0.3; // seconds after the voice ends
const END_HOLD = 1.0; // extra hold on the final end card

const BLUE = "#1028a0";
const NAVY = "#0a1860";
const YELLOW = "#ffd600";
const WHITE = "#ffffff";

type Label = {
  text: string;
  size: number;
  fg: string;
  bg: string;
  y: number; // top, px
  rotate?: number;
  delay?: number; // seconds after scene start
  bold?: boolean;
};

const SCENES: Label[][] = [
  [
    { text: "Nak telefon baru?", size: 92, fg: WHITE, bg: BLUE, y: 1180, rotate: -4, delay: 0.1 },
    { text: "Jangan beli dulu!", size: 100, fg: NAVY, bg: YELLOW, y: 1340, rotate: -4, delay: 0.9 },
  ],
  [
    { text: "CELCOMDIGI POSTPAID 5G 100", size: 58, fg: WHITE, bg: BLUE, y: 1180, delay: 0.2 },
    { text: "RM100 / bulan", size: 120, fg: NAVY, bg: YELLOW, y: 1300, delay: 2.6 },
    { text: "Unlimited 5G/4G Internet", size: 56, fg: WHITE, bg: NAVY, y: 1490, delay: 3.4, bold: true },
  ],
  [
    { text: "Unlimited 5G/4G Internet", size: 60, fg: NAVY, bg: WHITE, y: 1180, delay: 0.4, bold: true },
    { text: "Panggilan Tanpa Had", size: 60, fg: NAVY, bg: WHITE, y: 1330, delay: 2.9, bold: true },
    { text: "Viu Premium Access", size: 60, fg: NAVY, bg: YELLOW, y: 1480, delay: 4.6, bold: true },
  ],
  [
    { text: "Pilihan Telefon", size: 80, fg: WHITE, bg: BLUE, y: 140, rotate: -3, delay: 0.2 },
    { text: "PERCUMA!", size: 130, fg: NAVY, bg: YELLOW, y: 280, rotate: -3, delay: 1.6 },
    { text: "Redmi Note 17 5G  |  HONOR 600S 5G", size: 50, fg: WHITE, bg: NAVY, y: 1700, delay: 4.0, bold: true },
  ],
  [
    { text: "Memang berbaloi!", size: 96, fg: NAVY, bg: YELLOW, y: 160, rotate: -3, delay: 0.2 },
    { text: "untuk anda yang mencari telefon baru", size: 46, fg: WHITE, bg: BLUE, y: 330, rotate: -3, delay: 1.0, bold: true },
  ],
  [
    { text: "CELCOMDIGI POSTPAID 5G 100", size: 58, fg: WHITE, bg: BLUE, y: 1240, delay: 0.2 },
    { text: "RM100/bulan + TELEFON PERCUMA", size: 50, fg: NAVY, bg: YELLOW, y: 1360, delay: 0.5 },
    { text: "Redmi Note 17 5G  |  HONOR 600S 5G", size: 48, fg: WHITE, bg: NAVY, y: 1480, delay: 0.8, bold: true },
    { text: "JOM LANGGAN SEKARANG!", size: 72, fg: NAVY, bg: YELLOW, y: 1610, rotate: -3, delay: 2.6 },
    { text: "CelcomDigi Kuantan", size: 50, fg: WHITE, bg: BLUE, y: 1780, delay: 3.4, bold: true },
  ],
];

const sceneFrames = (durations as number[]).map((d, i) =>
  Math.round((LEAD + d + TAIL + (i === durations.length - 1 ? END_HOLD : 0)) * FPS),
);
export const totalFrames = sceneFrames.reduce((a, b) => a + b, 0);

const fontFaces = `
@font-face { font-family: InterXB; src: url(${staticFile("Inter-ExtraBold.otf")}); }
@font-face { font-family: InterB; src: url(${staticFile("Inter-Bold.otf")}); }
`;

const Pill: React.FC<{ label: Label }> = ({ label }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const start = Math.round((label.delay ?? 0) * fps);
  const s = spring({ frame: frame - start, fps, config: { damping: 12, stiffness: 160 } });
  const opacity = interpolate(frame - start, [0, 6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ position: "absolute", top: label.y, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
      <div
        style={{
          fontFamily: label.bold ? "InterB" : "InterXB",
          fontSize: label.size,
          lineHeight: 1.1,
          color: label.fg,
          background: label.bg,
          padding: `${label.size * 0.22}px ${label.size * 0.45}px`,
          borderRadius: label.size * 0.35,
          boxShadow: "0 10px 24px rgba(0,0,0,0.35)",
          whiteSpace: "nowrap",
          maxWidth: 1020,
          opacity,
          transform: `rotate(${label.rotate ?? 0}deg) scale(${0.6 + 0.4 * s}) translateY(${(1 - s) * 40}px)`,
        }}
      >
        {label.text}
      </div>
    </div>
  );
};

const Scene: React.FC<{ index: number; frames: number }> = ({ index, frames }) => {
  const frame = useCurrentFrame();
  // Gentle push-in on the still so it never feels frozen.
  const zoom = interpolate(frame, [0, frames], [1.0, 1.06]);
  const fade = interpolate(frame, [0, 6, frames - 6, frames], [0, 1, 1, index === 5 ? 1 : 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill style={{ backgroundColor: NAVY, opacity: index === 0 ? 1 : fade }}>
      <Img
        src={staticFile(`scene${index + 1}.jpg`)}
        style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom})` }}
      />
      {SCENES[index].map((l, k) => (
        <Pill key={k} label={l} />
      ))}
      <Sequence from={Math.round(LEAD * FPS)}>
        <Audio src={staticFile(`vo${index + 1}.wav`)} />
      </Sequence>
    </AbsoluteFill>
  );
};

export const Promo: React.FC = () => {
  let from = 0;
  return (
    <AbsoluteFill style={{ backgroundColor: NAVY }}>
      <style>{fontFaces}</style>
      {sceneFrames.map((f, i) => {
        const seq = (
          <Sequence key={i} from={from} durationInFrames={f}>
            <Scene index={i} frames={f} />
          </Sequence>
        );
        from += f;
        return seq;
      })}
    </AbsoluteFill>
  );
};
