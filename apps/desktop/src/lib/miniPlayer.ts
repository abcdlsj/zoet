/**
 * 4-corner magnetic layout and drag clamping for the Browse Mode Mini-Player (docs/DESIGN.md §6.3).
 */

import type { VideoDimensions, ViewportRect } from "./types";

export type MiniPlayerCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export const MINI_MARGIN = 20;
/** Keep top corners clear of the 44px Browse drag strip. */
export const MINI_TOP_INSET = 44 + 14;
export const MINI_CORNER_STORAGE_KEY = "zoet.miniPlayerCorner.v1";

export function isMiniPlayerCorner(v: unknown): v is MiniPlayerCorner {
  return (
    v === "top-left" ||
    v === "top-right" ||
    v === "bottom-left" ||
    v === "bottom-right"
  );
}

export function loadMiniPlayerCorner(): MiniPlayerCorner {
  try {
    const raw = localStorage.getItem(MINI_CORNER_STORAGE_KEY);
    return isMiniPlayerCorner(raw) ? raw : "bottom-right";
  } catch {
    return "bottom-right";
  }
}

export function saveMiniPlayerCorner(corner: MiniPlayerCorner): void {
  try {
    localStorage.setItem(MINI_CORNER_STORAGE_KEY, corner);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function computeMiniPlayerSize(
  windowWidth: number,
  windowHeight: number,
  dimensions: VideoDimensions | null,
): { width: number; height: number } {
  const maxW = Math.min(320, Math.max(160, windowWidth - MINI_MARGIN * 2));
  const maxH = Math.min(180, Math.max(90, windowHeight - MINI_TOP_INSET - MINI_MARGIN));
  let width = maxW;
  let height = maxH;
  if (dimensions && dimensions.width > 0 && dimensions.height > 0) {
    const ratio = dimensions.width / dimensions.height;
    if (maxW / maxH > ratio) {
      width = Math.round(maxH * ratio);
      height = Math.round(maxH);
    } else {
      width = Math.round(maxW);
      height = Math.round(maxW / ratio);
    }
  }
  return { width, height };
}

export function computeMiniPlayerRectForCorner(
  windowWidth: number,
  windowHeight: number,
  dimensions: VideoDimensions | null,
  corner: MiniPlayerCorner,
): ViewportRect {
  const { width, height } = computeMiniPlayerSize(windowWidth, windowHeight, dimensions);
  const leftX = MINI_MARGIN;
  const rightX = Math.max(MINI_MARGIN, windowWidth - width - MINI_MARGIN);
  const topY = MINI_TOP_INSET;
  const bottomY = Math.max(MINI_TOP_INSET, windowHeight - height - MINI_MARGIN);

  switch (corner) {
    case "top-left":
      return { x: leftX, y: topY, width, height };
    case "top-right":
      return { x: rightX, y: topY, width, height };
    case "bottom-left":
      return { x: leftX, y: bottomY, width, height };
    case "bottom-right":
      return { x: rightX, y: bottomY, width, height };
  }
}

export function clampMiniPlayerPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  windowWidth: number,
  windowHeight: number,
): ViewportRect {
  const maxX = Math.max(MINI_MARGIN, windowWidth - width - MINI_MARGIN);
  const maxY = Math.max(MINI_TOP_INSET, windowHeight - height - MINI_MARGIN);
  return {
    x: Math.round(Math.min(maxX, Math.max(MINI_MARGIN, x))),
    y: Math.round(Math.min(maxY, Math.max(MINI_TOP_INSET, y))),
    width,
    height,
  };
}

/** Snaps a dragged mini-player rect to the nearest of the 4 window corners. */
export function snapMiniPlayerCorner(
  rect: ViewportRect,
  windowWidth: number,
  windowHeight: number,
): MiniPlayerCorner {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const isRight = centerX >= windowWidth / 2;
  const isBottom = centerY >= (MINI_TOP_INSET + windowHeight) / 2;
  if (isBottom) {
    return isRight ? "bottom-right" : "bottom-left";
  }
  return isRight ? "top-right" : "top-left";
}
