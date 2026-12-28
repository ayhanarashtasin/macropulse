"use client";

import { useEffect, useRef, useState } from "react";
import * as echarts from "echarts";

interface EChartCanvasProps {
  option: echarts.EChartsOption;
  /** Text alternative describing what the chart shows and its latest values. */
  label: string;
  heightClassName?: string;
  syncGroup?: string;
  onWidthChange?: (width: number) => void;
}

export function EChartCanvas({
  option,
  label,
  heightClassName = "h-[270px] sm:h-[320px]",
  syncGroup,
  onWidthChange,
}: EChartCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const onWidthChangeRef = useRef(onWidthChange);
  onWidthChangeRef.current = onWidthChange;
  // Lines the reader switched off in the legend, kept when new data replaces the chart options
  const legendSelectedRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    instanceRef.current = chart;
    chart.on("legendselectchanged", (event) => {
      Object.assign(legendSelectedRef.current, (event as { selected: Record<string, boolean> }).selected);
    });
    if (syncGroup) {
      chart.group = syncGroup;
      echarts.connect(syncGroup);
    }

    // On a chart that can zoom, ECharts cancels every wheel turn, even the ones it does not use, and the page
    // stops scrolling. So it gets the wheel only with Ctrl held, and it loses the finger (and hides its tooltip)
    // as soon as the browser starts to scroll the page with that finger.
    const listeners = new AbortController();
    const listen = { capture: true, passive: true, signal: listeners.signal };
    let pageScrolling = false;
    el.addEventListener("wheel", (event) => !event.ctrlKey && event.stopPropagation(), listen);
    el.addEventListener("touchstart", () => (pageScrolling = false), listen);
    el.addEventListener("touchmove", (event) => pageScrolling && event.stopPropagation(), listen);
    el.addEventListener(
      "pointercancel",
      () => {
        pageScrolling = true;
        chart.getZr().trigger("globalout", { type: "globalout" });
      },
      listen,
    );

    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && onWidthChangeRef.current) onWidthChangeRef.current(w);
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      listeners.abort();
      chart.dispose();
      instanceRef.current = null;
    };
  }, [syncGroup]);

  useEffect(() => {
    instanceRef.current?.setOption(
      {
        animation: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        textStyle: { fontFamily: getComputedStyle(document.body).fontFamily },
        ...option,
        legend: option.legend && { ...option.legend, selected: { ...legendSelectedRef.current } },
      },
      { notMerge: true, lazyUpdate: true },
    );
  }, [option, syncGroup]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={label}
      // Up and down scrolls the page; sideways and pinch are for the chart
      className={`w-full ${option.dataZoom ? "touch-pan-y" : ""} ${heightClassName}`}
    />
  );
}

/** Shared helper hook so charts can tune margins/labels on narrow mobile screens. */
export function useCompactChartWidth() {
  const [compact, setCompact] = useState(false);
  const handleWidth = (w: number) => {
    const next = w > 0 && w < 440;
    setCompact((prev) => (prev === next ? prev : next));
  };
  return { compact, handleWidth };
}
