import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";

export type MenuItem =
  | "divider"
  | { label: string; icon: LucideIcon; onClick: () => void; danger?: boolean; disabled?: boolean };

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Clamp so the menu stays inside the viewport.
  const [pos, setPos] = useState({ x, y });

  useEffect(() => {
    const el = ref.current;
    if (el) {
      // offsetWidth/Height ignore the opening scale animation, so the clamp uses the real size.
      const phone = window.matchMedia("(max-width: 1023px)").matches;
      const margin = phone ? 12 : 8;
      const bottom = phone ? 96 : 8; // keep clear of the phone tab bar
      setPos({
        x: Math.max(margin, Math.min(x, window.innerWidth - el.offsetWidth - margin)),
        y: Math.max(margin, Math.min(y, window.innerHeight - el.offsetHeight - bottom)),
      });
    }
  }, [x, y]);

  useEffect(() => {
    const close = () => onClose();
    // Close as soon as the mouse is pressed anywhere outside the menu. Listening in the
    // capture phase means window drags and controls that stop the click can't keep it open.
    const onPointerDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    // Defer so the opening right-click doesn't immediately close it.
    const id = window.setTimeout(() => {
      window.addEventListener("pointerdown", onPointerDown, true);
      window.addEventListener("contextmenu", close);
      window.addEventListener("scroll", close, true);
      window.addEventListener("blur", close);
      window.addEventListener("keydown", onKey);
    }, 0);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  // Portal to <body>: inside a desktop window the menu would inherit the window's layout and stretch full width.
  return createPortal(
    <>
    <div className="ctx-scrim" aria-hidden="true" />
    <motion.div
      ref={ref}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.1 }}
      style={{ left: pos.x, top: pos.y }}
      onClick={(e) => e.stopPropagation()}
      className="ctx-menu panel fixed z-[60] min-w-56 overflow-hidden p-1.5"
    >
      {items.map((item, i) =>
        item === "divider" ? (
          <div key={i} className="ctx-sep my-1 h-px bg-white/10" />
        ) : (
          <button
            key={i}
            disabled={item.disabled}
            onClick={() => { item.onClick(); onClose(); }}
            className={`ctx-item ${item.danger ? "is-danger" : ""} flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition disabled:opacity-40 ${item.danger ? "text-rose-300 hover:bg-rose-500/15" : "text-slate-200 hover:bg-white/10"}`}
          >
            <item.icon className="h-4 w-4 shrink-0" />
            {item.label}
          </button>
        ),
      )}
    </motion.div>
    </>,
    document.body,
  );
}
