"use client";

import { type RefObject, useEffect } from "react";

const EDGE = 6;
const MIN = 60;

export function useResizableTableColumns(container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const style = document.createElement("style");
    document.body.append(style);
    const widths = new Map<string, number>();
    let tables = 0;

    const render = () => {
      style.textContent = [...widths]
        .map(([key, width]) => {
          const [table, column] = key.split(":");
          return `[data-column-widths="${table}"] tr > :nth-child(${column}) { width: ${width}px; min-width: ${width}px; max-width: ${width}px; }`;
        })
        .join("\n");
    };

    const edgeAt = (event: MouseEvent) => {
      const root = container.current;
      const target = event.target as HTMLElement | null;
      if (!root || !target || !root.contains(target)) return null;
      const head = target.closest<HTMLTableCellElement>('[data-slot="detail-table"] [data-slot="table-head"]');
      const table = head?.closest("table");
      if (!head || !table || head.getBoundingClientRect().right - event.clientX > EDGE) return null;
            if (table.dataset.columnWidths === undefined) table.dataset.columnWidths = String(++tables);
      return { head, key: `${table.dataset.columnWidths}:${head.cellIndex + 1}` };
    };

    const down = (event: PointerEvent) => {
      const edge = edgeAt(event);
      if (!edge) return;
      event.preventDefault();
      event.stopPropagation();
      const [x, start] = [event.clientX, edge.head.getBoundingClientRect().width];
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const move = (e: PointerEvent) => {
        widths.set(edge.key, Math.max(MIN, Math.round(start + e.clientX - x)));
        render();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        const swallow = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
        };
        window.addEventListener("click", swallow, true);
        setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };

    const reset = (event: MouseEvent) => {
      const edge = edgeAt(event);
      if (!edge) return;
      event.preventDefault();
      event.stopPropagation();
      widths.delete(edge.key);
      render();
    };

    document.addEventListener("pointerdown", down, true);
    document.addEventListener("dblclick", reset, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("dblclick", reset, true);
      style.remove();
    };
  }, [container]);
}