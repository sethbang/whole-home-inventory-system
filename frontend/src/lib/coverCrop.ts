export interface SourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * The part of a srcW×srcH frame that `object-fit: cover` shows in a
 * boxW×boxH box, centred, in whole pixels and inside the source.
 * A box with no size gives back the whole frame.
 */
export function coverCrop(
  srcW: number,
  srcH: number,
  boxW: number,
  boxH: number,
): SourceRect {
  if (boxW <= 0 || boxH <= 0 || srcW <= 0 || srcH <= 0) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  }
  const srcRatio = srcW / srcH;
  const boxRatio = boxW / boxH;
  let sw = srcW;
  let sh = srcH;
  if (srcRatio > boxRatio) {
    sw = Math.round(srcH * boxRatio);
  } else if (srcRatio < boxRatio) {
    sh = Math.round(srcW / boxRatio);
  }
  sw = Math.min(srcW, Math.max(1, sw));
  sh = Math.min(srcH, Math.max(1, sh));
  return {
    sx: Math.round((srcW - sw) / 2),
    sy: Math.round((srcH - sh) / 2),
    sw,
    sh,
  };
}
