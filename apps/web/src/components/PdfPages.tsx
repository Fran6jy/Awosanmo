import { useEffect, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Phone PDF reader: draws each page onto a canvas in a normal scrolling column.
 * Phone browsers can't scroll a PDF inside an iframe (iOS shows page one only,
 * Android shows a download button), so we render the pages ourselves.
 * Pages draw as they come near the screen, so long books stay quick.
 */
export function PdfPages({ src, zoom }: { src: string; zoom: number }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setDoc(null); setError(null);
    const task = getDocument({ url: src, withCredentials: true });
    task.promise.then((d) => { if (!cancelled) setDoc(d); }).catch((e: Error) => { if (!cancelled) setError(e.message || "Could not open this PDF."); });
    return () => { cancelled = true; void task.destroy(); };
  }, [src]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const pageWidth = Math.max(200, (width - 16) * (zoom / 100));
  return (
    <div ref={scroller} className="pdf-pages">
      {error ? <p className="pdf-pages-msg">{error}</p> : !doc ? <p className="pdf-pages-msg">Opening PDF…</p> : null}
      {doc && width > 0 && Array.from({ length: doc.numPages }, (_, i) => (
        <PdfPage key={i} doc={doc} number={i + 1} width={pageWidth} root={scroller.current} />
      ))}
      {doc ? <p className="pdf-pages-msg">{doc.numPages} page{doc.numPages === 1 ? "" : "s"}</p> : null}
    </div>
  );
}

function PdfPage({ doc, number, width, root }: { doc: PDFDocumentProxy; number: number; width: number; root: HTMLElement | null }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(number <= 2);
  const [ratio, setRatio] = useState(1.414); // A4 until the real size is known

  useEffect(() => {
    const el = holder.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setVisible(true); }, { root, rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root, visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    void doc.getPage(number).then((page) => {
      if (cancelled || !canvas.current) return;
      const base = page.getViewport({ scale: 1 });
      setRatio(base.height / base.width);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      const c = canvas.current;
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      task = page.render({ canvasContext: c.getContext("2d")!, viewport });
      task.promise.catch(() => undefined);
    });
    return () => { cancelled = true; task?.cancel(); };
  }, [doc, number, visible, width]);

  return (
    <div ref={holder} className="pdf-page" style={{ width, height: width * ratio }}>
      {visible ? <canvas ref={canvas} aria-label={`Page ${number}`} /> : null}
    </div>
  );
}
