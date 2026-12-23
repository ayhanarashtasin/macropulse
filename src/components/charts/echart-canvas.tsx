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

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    instanceRef.current = chart;
    if (syncGroup) {
      chart.group = syncGroup;
      echarts.connect(syncGroup);
    }

    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && onWidthChangeRef.current) onWidthChangeRef.current(w);
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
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
      },
      { notMerge: true, lazyUpdate: true },
    );
  }, [option, syncGroup]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={label}
      className={`w-full ${heightClassName}`}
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
