"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import AssetLogo from "./AssetLogo";
import type { Stock } from "./types";
import { useQuotes } from "./useQuotes";

/** Items rendered at once, and how far ahead prices are fetched. */
const WINDOW = 30;
const CHUNK = 20;
/** Pixels per second. */
const SPEED = 40;

/** Endlessly scrolling prices of every selectable Stock and ETF. Pauses under the pointer.
 *  Only a window of the list is rendered, so it works for thousands of listings. */
export default function TickerTape({ stocks, onPick }: { stocks: Stock[]; onPick: (s: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  /** Position of the leftmost item; grows forever and wraps around the list. */
  const [start, setStart] = useState(0);
  const n = stocks.length;
  const from = start - (start % CHUNK);
  const quotes = useQuotes(n ? Array.from({ length: Math.min(n, CHUNK * 3) }, (_, i) => stocks[(from + i) % n].symbol) : []);

  useEffect(() => {
    if (!n || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const el = track.current;
      const paused = box.current?.matches(":hover") || box.current?.querySelector(":focus-visible");
      if (el && !paused && el.offsetWidth > 0) {
        offset.current += (Math.min(now - last, 100) / 1000) * SPEED;
        const width = (el.firstElementChild as HTMLElement).offsetWidth;
        if (offset.current >= width) {
          offset.current -= width;
          // Drop the item that left the screen in the same frame as the shift, to avoid a jump.
          flushSync(() => setStart((s) => s + 1));
        }
        el.style.transform = `translateX(${-offset.current}px)`;
      }
      last = now;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [n]);

  return (
    <div className="tape" ref={box} role="region" aria-label="Live prices">
      <div className="tape-track" ref={track}>
        {n > 0 && Array.from({ length: WINDOW }, (_, i) => {
          const s = stocks[(start + i) % n];
          const q = quotes[s.symbol];
          const up = !!q && q.change >= 0;
          return (
            // Tickers without a price keep an empty slot.
            <div key={start + i}>
              {q !== null && (
                <button className="tape-item" onClick={() => onPick(s.symbol)} title={s.name ?? s.symbol}>
                  <AssetLogo symbol={s.symbol} icon={s.icon} size={20} />
                  <b>{s.symbol}</b>
                  {q ? (
                    <>
                      <span>${q.price.toFixed(2)}</span>
                      <span className={up ? "up" : "down"}>{(q.change * 100).toFixed(2)}% {up ? "↗" : "↘"}</span>
                    </>
                  ) : (
                    <span className="muted">…</span>
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
