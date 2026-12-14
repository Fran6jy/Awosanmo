/**
 * Awosanmo's own app icon set: filled glyphs on a lit gradient squircle, drawn for this app
 * (not copies of any platform's icons). Used in the macOS dock and on the iOS home screen.
 */
export type AppIconName = "dashboard" | "files" | "downloads" | "upload" | "music" | "system";

const ICONS: Record<AppIconName, [string, string, string]> = {
  dashboard: ["#5ac8fa", "#0a64d8", `<rect x="15" y="15" width="13" height="13" rx="3.5" fill="#fff"/><rect x="32" y="15" width="13" height="13" rx="3.5" fill="#fff" opacity=".85"/><rect x="15" y="32" width="13" height="13" rx="3.5" fill="#fff" opacity=".85"/><rect x="32" y="32" width="13" height="13" rx="3.5" fill="#fff" opacity=".7"/>`],
  files: ["#6fd3ff", "#1769e0", `<path d="M13 20a4 4 0 0 1 4-4h9l4 4h13a4 4 0 0 1 4 4v3H13z" fill="#d6ecff"/><rect x="18" y="19" width="24" height="14" rx="2" fill="#fff" opacity=".95"/><path d="M13 25a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3v15a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z" fill="#fff"/><rect x="20" y="33" width="20" height="3" rx="1.5" fill="#1769e0" opacity=".35"/>`],
  downloads: ["#7ee0d0", "#0f9b8e", `<circle cx="30" cy="30" r="16" fill="#fff"/><path d="M30 20v14m-6-6 6 6 6-6" stroke="#0f9b8e" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><rect x="22" y="38" width="16" height="3" rx="1.5" fill="#0f9b8e"/>`],
  upload: ["#9be07a", "#2e9e3f", `<path d="M13 22a4 4 0 0 1 4-4h9l4 4h13a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z" fill="#fff"/><path d="M30 39V27m-5.5 5.5L30 27l5.5 5.5" stroke="#2e9e3f" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`],
  music: ["#ff6b81", "#e5133a", `<path d="M25 18.5 41 15v19.5" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M25 18.5V38" stroke="#fff" stroke-width="3.6" stroke-linecap="round" fill="none"/><ellipse cx="21" cy="38.5" rx="5.6" ry="4.6" fill="#fff"/><ellipse cx="37" cy="35" rx="5.6" ry="4.6" fill="#fff"/>`],
  system: ["#c3cad4", "#6b7686", `<path d="M42.79 26.72 L46.81 27.45 L46.81 32.55 L42.79 33.28 L41.36 36.72 L43.69 40.08 L40.08 43.69 L36.72 41.36 L33.28 42.79 L32.55 46.81 L27.45 46.81 L26.72 42.79 L23.28 41.36 L19.92 43.69 L16.31 40.08 L18.64 36.72 L17.21 33.28 L13.19 32.55 L13.19 27.45 L17.21 26.72 L18.64 23.28 L16.31 19.92 L19.92 16.31 L23.28 18.64 L26.72 17.21 L27.45 13.19 L32.55 13.19 L33.28 17.21 L36.72 18.64 L40.08 16.31 L43.69 19.92 L41.36 23.28 Z" fill="#fff"/><circle cx="30" cy="30" r="9.5" fill="#8a94a3"/><circle cx="30" cy="30" r="5" fill="#fff"/>`],
};

import { useId } from "react";

export function AppIcon({ name, className = "" }: { name: AppIconName; className?: string }) {
  const [from, to, glyph] = ICONS[name];
  const id = `app-icon-${name}-${useId().replace(/:/g, "")}`;
  return (
    <svg viewBox="0 0 60 60" className={`app-icon ${className}`} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".35" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <filter id={`${id}-drop`} x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="1.2" stdDeviation="1.1" floodColor="#000" floodOpacity=".22" /></filter>
      </defs>
      <rect width="60" height="60" rx="13.5" fill={`url(#${id}-bg)`} />
      <rect width="60" height="60" rx="13.5" fill={`url(#${id}-shine)`} />
      <rect x=".5" y=".5" width="59" height="59" rx="13" fill="none" stroke="#fff" strokeOpacity=".28" />
      <g filter={`url(#${id}-drop)`} dangerouslySetInnerHTML={{ __html: glyph }} />
    </svg>
  );
}
