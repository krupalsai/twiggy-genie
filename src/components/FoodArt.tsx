"use client";
// Card artwork. When a licensed photo is mapped for the dish or cuisine
// (public/food, credited in public/food/CREDITS.md) it renders the photo;
// otherwise, or if the file fails to load, it draws the generated SVG motif
// from the id hash. No third-party marks or copied brand imagery either way.
import { useState } from "react";
import { artMotif, artPalette, artSeed } from "@/lib/explore";

type Variant = "card" | "hero" | "thumb";

export function FoodArt({
  id,
  label,
  variant = "card",
  photo = null,
}: {
  id: string;
  label?: string;
  variant?: Variant;
  photo?: string | null;
}) {
  const [broken, setBroken] = useState(false);
  const seed = artSeed(id);
  const p = artPalette(seed);
  const motif = artMotif(seed);
  const gid = `ga-${seed.toString(36)}-${variant}`;

  return (
    <div
      className={`art art-${variant}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {photo && !broken && (
        <img
          src={photo}
          alt={label ?? ""}
          loading="lazy"
          className="art-photo"
          onError={() => setBroken(true)}
        />
      )}
      <svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" focusable="false"
        style={photo && !broken ? { display: "none" } : undefined}>
        <defs>
          <linearGradient id={gid} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={p.from} />
            <stop offset="100%" stopColor={p.to} />
          </linearGradient>
        </defs>
        <rect width="400" height="240" fill={`url(#${gid})`} />
        <circle cx="330" cy="42" r="66" fill={p.accent} opacity="0.14" />
        <circle cx="58" cy="206" r="52" fill={p.ink} opacity="0.07" />

        {motif === 0 && (
          <g>
            <circle cx="200" cy="122" r="72" fill="#ffffff" opacity="0.62" />
            <circle cx="200" cy="122" r="72" fill="none" stroke={p.ink} strokeOpacity="0.22" strokeWidth="3" />
            <circle cx="200" cy="122" r="50" fill="none" stroke={p.ink} strokeOpacity="0.14" strokeWidth="2" />
            <circle cx="176" cy="104" r="15" fill={p.accent} opacity="0.72" />
            <circle cx="222" cy="112" r="11" fill={p.ink} opacity="0.32" />
            <circle cx="196" cy="146" r="9" fill={p.accent} opacity="0.5" />
          </g>
        )}

        {motif === 1 && (
          <g>
            <path d="M118 130h164a82 82 0 0 1-164 0z" fill="#ffffff" opacity="0.66" />
            <path d="M118 130h164a82 82 0 0 1-164 0z" fill="none" stroke={p.ink} strokeOpacity="0.24" strokeWidth="3" />
            <ellipse cx="200" cy="130" rx="82" ry="15" fill={p.accent} opacity="0.34" />
            <circle cx="176" cy="126" r="9" fill={p.ink} opacity="0.3" />
            <circle cx="204" cy="122" r="7" fill={p.accent} opacity="0.7" />
            <circle cx="226" cy="127" r="6" fill={p.ink} opacity="0.22" />
            <path d="M180 96c10-12-6-20 2-32" fill="none" stroke={p.ink} strokeOpacity="0.24" strokeWidth="3" strokeLinecap="round" />
            <path d="M212 94c10-12-6-20 2-32" fill="none" stroke={p.ink} strokeOpacity="0.18" strokeWidth="3" strokeLinecap="round" />
          </g>
        )}

        {motif === 2 && (
          <g>
            <path d="M126 160c0-44 33-78 74-78s74 34 74 78z" fill="#ffffff" opacity="0.64" />
            <path d="M126 160c0-44 33-78 74-78s74 34 74 78z" fill="none" stroke={p.ink} strokeOpacity="0.22" strokeWidth="3" />
            <ellipse cx="200" cy="160" rx="74" ry="11" fill={p.ink} opacity="0.12" />
            <circle cx="176" cy="126" r="5" fill={p.accent} opacity="0.8" />
            <circle cx="198" cy="112" r="4" fill={p.ink} opacity="0.3" />
            <circle cx="222" cy="124" r="6" fill={p.accent} opacity="0.55" />
            <circle cx="206" cy="140" r="4" fill={p.ink} opacity="0.24" />
            <path d="M200 82v-14" stroke={p.ink} strokeOpacity="0.24" strokeWidth="3" strokeLinecap="round" />
          </g>
        )}

        {motif === 3 && (
          <g>
            <path d="M200 168c-40-18-52-56-40-88 40 6 60 40 40 88z" fill="#ffffff" opacity="0.6" />
            <path d="M200 168c-40-18-52-56-40-88 40 6 60 40 40 88z" fill="none" stroke={p.ink} strokeOpacity="0.22" strokeWidth="3" />
            <path d="M200 168c40-18 52-56 40-88-40 6-60 40-40 88z" fill={p.accent} opacity="0.28" />
            <path d="M200 176v-58" stroke={p.ink} strokeOpacity="0.26" strokeWidth="3" strokeLinecap="round" />
            <circle cx="200" cy="196" r="7" fill={p.accent} opacity="0.6" />
          </g>
        )}
      </svg>
    </div>
  );
}
