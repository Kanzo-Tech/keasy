"use client";

import { type RefObject, useEffect } from "react";

const DELAY = 300;

export function useFullTextOnHover(container: RefObject<HTMLElement | null>, delay = DELAY) {
  useEffect(() => {
    let tip: HTMLDivElement | null = null;
    let timer: number | undefined;
    let current: HTMLElement | null = null;

    const hide = () => {
      window.clearTimeout(timer);
      current = null;
      tip?.remove();
      tip = null;
    };

    const show = (el: HTMLElement) => {
      const text = el.textContent?.trim();
      if (!text) return;
      tip = document.createElement("div");
      tip.setAttribute("role", "tooltip");
      tip.className =
        "pointer-events-none fixed z-50 max-w-sm break-words rounded-md bg-foreground px-2 py-1 text-background text-xs shadow-md";
      tip.textContent = text;
      document.body.append(tip);

      const box = el.getBoundingClientRect();
      const below = box.bottom + 4;
      const top = below + tip.offsetHeight > window.innerHeight ? box.top - tip.offsetHeight - 4 : below;
      const left = Math.max(8, Math.min(box.left, window.innerWidth - tip.offsetWidth - 8));
      tip.style.top = `${top}px`;
      tip.style.left = `${left}px`;
    };

    const truncatedAt = (target: HTMLElement | null) => {
      const root = container.current;
      if (!root || !target || !root.contains(target)) return null;
      for (let el: HTMLElement | null = target; el && el !== root; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis") return el;
      }
      return null;
    };

    const over = (event: PointerEvent) => {
      const el = truncatedAt(event.target as HTMLElement | null);
      if (el === current) return;
      hide();
      if (!el) return;
      current = el;
      timer = window.setTimeout(() => show(el), delay);
    };

    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", hide);
    document.documentElement.addEventListener("pointerleave", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", hide);
      document.documentElement.removeEventListener("pointerleave", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, [container, delay]);
}