// 色彩换算纯函数：hex / RGB / HSV（即 HSB）/ HSL 互转。
// 采用 W3C 与维基百科公开的标准公式（react-colorful、culori 等库同源实现），
// 全部为无副作用纯函数。约定：h ∈ [0, 360)，s/v/l/a ∈ [0, 1]，RGB 各通道 0-255，
// hex 输出一律为小写 "#rrggbb"（8 位为 "#rrggbbaa"）。

export interface RGB {
  r: number; // 0-255
  g: number; // 0-255
  b: number; // 0-255
}

export interface HSV {
  h: number; // 0-360
  s: number; // 0-1
  v: number; // 0-1
}

export interface HSL {
  h: number; // 0-360
  s: number; // 0-1
  l: number; // 0-1
}

export interface HSVA extends HSV {
  a: number; // 0-1
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 把色相规整到 [0, 360)：负值/超界回环 */
function normalizeHue(h: number): number {
  return ((h % 360) + 360) % 360;
}

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** 解析 hex 字符串（支持 3/4/6/8 位、可有 # 前缀、大小写不限）；非法返回 null */
export function parseHex(hex: string): (RGB & { a: number }) | null {
  const m = HEX_RE.exec(hex.trim());
  if (!m) return null;
  let s = m[1];
  if (s.length <= 4) s = [...s].map((c) => c + c).join(""); // 3/4 位扩为 6/8 位
  if (s.length === 6) {
    const n = parseInt(s, 16);
    return { r: (n >>> 16) & 255, g: (n >>> 8) & 255, b: n & 255, a: 1 };
  }
  const n = parseInt(s, 16);
  return { r: (n >>> 24) & 255, g: (n >>> 16) & 255, b: (n >>> 8) & 255, a: (n & 255) / 255 };
}

const byte = (v: number) => Math.round(v).toString(16).padStart(2, "0");

/** 输出 "#rrggbb"（小写） */
export function rgbToHex({ r, g, b }: RGB): string {
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

/** 输出 "#rrggbbaa"（小写） */
export function rgbaToHex({ r, g, b }: RGB, a = 1): string {
  return `#${byte(r)}${byte(g)}${byte(b)}${byte(clamp01(a) * 255)}`;
}

export function rgbToHsv({ r, g, b }: RGB): HSV {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rr) h = ((gg - bb) / d) % 6;
    else if (max === gg) h = (bb - rr) / d + 2;
    else h = (rr - gg) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToRgb({ h, s, v }: HSV): RGB {
  h = normalizeHue(h);
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let rr = 0;
  let gg = 0;
  let bb = 0;
  if (h < 60) [rr, gg, bb] = [c, x, 0];
  else if (h < 120) [rr, gg, bb] = [x, c, 0];
  else if (h < 180) [rr, gg, bb] = [0, c, x];
  else if (h < 240) [rr, gg, bb] = [0, x, c];
  else if (h < 300) [rr, gg, bb] = [x, 0, c];
  else [rr, gg, bb] = [c, 0, x];
  return {
    r: Math.round((rr + m) * 255),
    g: Math.round((gg + m) * 255),
    b: Math.round((bb + m) * 255),
  };
}

export function rgbToHsl({ r, g, b }: RGB): HSL {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rr) h = ((gg - bb) / d) % 6;
    else if (max === gg) h = (bb - rr) / d + 2;
    else h = (rr - gg) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, l };
}

export function hslToRgb({ h, s, l }: HSL): RGB {
  h = normalizeHue(h);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rr = 0;
  let gg = 0;
  let bb = 0;
  if (h < 60) [rr, gg, bb] = [c, x, 0];
  else if (h < 120) [rr, gg, bb] = [x, c, 0];
  else if (h < 180) [rr, gg, bb] = [0, c, x];
  else if (h < 240) [rr, gg, bb] = [0, x, c];
  else if (h < 300) [rr, gg, bb] = [x, 0, c];
  else [rr, gg, bb] = [c, 0, x];
  return {
    r: Math.round((rr + m) * 255),
    g: Math.round((gg + m) * 255),
    b: Math.round((bb + m) * 255),
  };
}

/** HSV → "#rrggbb" */
export function hsvToHex(hsv: HSV): string {
  return rgbToHex(hsvToRgb(hsv));
}

/** HSVA → "#rrggbbaa" */
export function hsvaToHexa(hsva: HSVA): string {
  return rgbaToHex(hsvToRgb(hsva), hsva.a);
}

/** hex（6/8 位）→ HSVA；非法返回 null。3/4 位缩写也可（自动扩展） */
export function hexToHsva(hex: string): HSVA | null {
  const parsed = parseHex(hex);
  if (!parsed) return null;
  return { ...rgbToHsv(parsed), a: parsed.a };
}
