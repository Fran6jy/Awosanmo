import { useState } from "react";
import { Check, Copy, Share2, Video, X } from "lucide-react";

export function OpenStreamWithModal({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const absolute = new URL(src, window.location.origin).href;
  function openInVlc() {
    onClose();
    if (/Android/i.test(navigator.userAgent)) {
      const target = absolute.replace(/^https?:\/\//, "");
      const scheme = absolute.startsWith("https:") ? "https" : "http";
      window.location.href = `intent://${target}#Intent;scheme=${scheme};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;package=org.videolan.vlc;end`;
      return;
    }
    window.location.href = `vlc://${absolute}`;
  }
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(absolute);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { window.prompt("Copy this private stream URL:", absolute); }
  }
  async function share() {
    if (navigator.share) {
      try { await navigator.share({ title, url: absolute }); onClose(); return; }
      catch (error) { if ((error as DOMException).name === "AbortError") return; }
    }
    await copyUrl();
  }
  return <div className="scrim fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center" onClick={onClose}>
    <section className="external-sheet panel w-full max-w-sm p-3" onClick={e => e.stopPropagation()} aria-modal="true" role="dialog" aria-label="Open stream with">
      <div className="flex items-center justify-between px-2 py-1">
        <div><h2 className="font-semibold text-white">Open stream with</h2><p className="mt-0.5 text-xs text-slate-400">Choose how this device should receive it.</p></div>
        <button onClick={onClose} className="icon-btn" aria-label="Close"><X className="h-4 w-4" /></button>
      </div>
      <div className="mt-2 grid gap-1">
        <button onClick={openInVlc} className="external-choice"><Video /><span><b>VLC</b><small>Open directly in the VLC app</small></span></button>
        <button onClick={() => void share()} className="external-choice"><Share2 /><span><b>Another app</b><small>Use Android or iOS sharing</small></span></button>
        <button onClick={() => void copyUrl()} className="external-choice"><span className="grid h-5 w-5 place-items-center">{copied ? <Check /> : <Copy />}</span><span><b>{copied ? "Copied" : "Copy stream URL"}</b><small>Paste into any network player</small></span></button>
      </div>
    </section>
  </div>;
}
