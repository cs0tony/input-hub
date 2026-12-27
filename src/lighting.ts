import type { Capabilities } from "./api/device";
import type { StoredProfile } from "./api/profiles";

type Lighting = NonNullable<Capabilities["lighting"]>;

export interface LightState {
  effect: number;
  brightness: number;
  speed: number;
  direction: number;
  singleColor?: boolean;
  fullColor?: boolean;
  mixing?: boolean;
  color: string;
  bg?: [number, number, number];
  power?: number;
}

export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function rgbHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function packedColor(rgb: number) {
  return rgbHex((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
}

export function profileLight(
  spec: Lighting, mode: number, brightness: number, speed: number, color: number,
  table?: number[] | null, rgb?: number,
): LightState {
  const offset = mode * spec.effectStride;
  const palette: string[] = spec.palette ?? [];
  return {
    effect: mode, brightness, speed, direction: 0, singleColor: true, mixing: color > 0,
    color: table && table.length === spec.effectBytes && offset >= 0 && offset + 2 < table.length
      ? rgbHex(table[offset], table[offset + 1], table[offset + 2])
      : rgb !== undefined ? packedColor(rgb) : palette[color % palette.length] ?? "#ff0000",
  };
}

function pageSpeed(spec: Lighting, speed: number) {
  return spec.speed.invert ? spec.speed.max + spec.speed.min - speed : speed;
}

function validDirection(spec: Lighting, direction: number) {
  return direction > spec.maxDirection ? 0 : direction;
}

/** Field offsets apply to both a settings page and a light-zone response. */
export function decodePage(spec: Lighting, bytes: number[] | null): LightState | null {
  if (!bytes || (spec.profileBytes && bytes.length !== spec.profileBytes)) return null;
  const f = spec.fields;
  for (const [index, value] of Object.entries(spec.responseFields ?? {})) {
    if (bytes[Number(index)] !== value) return null;
  }
  const required = [f.mode, f.brightness, f.speed, f.direction, f.colorMode, f.rgb, f.rgb + 2];
  if (spec.storage === "zone") required.push(f.bg, f.bg + 2, f.power);
  if (!required.every((i) => Number.isInteger(i) && i >= 0 && i < bytes.length)) return null;
  const state = {
    effect: bytes[f.mode],
    brightness: bytes[f.brightness],
    speed: pageSpeed(spec, bytes[f.speed]),
    direction: validDirection(spec, bytes[f.direction]),
    color: rgbHex(bytes[f.rgb], bytes[f.rgb + 1], bytes[f.rgb + 2]),
  };
  if (spec.storage === "page") return { ...state, singleColor: !bytes[f.colorMode] };
  return {
    ...state,
    fullColor: bytes[f.colorMode] === 1,
    bg: [bytes[f.bg], bytes[f.bg + 1], bytes[f.bg + 2]],
    power: bytes[f.power],
  };
}

export function patchLightPage(spec: Lighting, bytes: number[], cur: LightState): number[] {
  if (spec.storage !== "page" || !decodePage(spec, bytes)) throw new Error("Invalid light page");
  const f = spec.fields;
  const page = [...bytes];
  page[f.mode] = cur.effect;
  page[f.brightness] = cur.brightness;
  page[f.speed] = pageSpeed(spec, cur.speed);
  page[f.direction] = cur.direction;
  page[f.colorMode] = Number(!cur.singleColor);
  if (cur.singleColor) page.splice(f.rgb, 3, ...hexToRgb(cur.color));
  return page;
}

export function storedLight(spec: Lighting, profile: StoredProfile): LightState | null {
  const { light: p, profileBytes: bytes } = profile;
  if (spec.storage === "profile") {
    if (p?.mode != null && p.brightness != null && p.speed != null) {
      return profileLight(spec, p.mode, p.brightness, p.speed, p.color ?? 0, profile.ledEffect, p.rgb);
    }
    const mode = bytes[spec.fields.mode];
    const slot = spec.paramsOffset + spec.paramsStride * mode;
    if (bytes.length !== spec.profileBytes || !Number.isInteger(slot) || slot < 0 || slot + 1 >= bytes.length) return null;
    return profileLight(spec, mode, bytes[slot], bytes[slot + 1] >> spec.speedShift,
      bytes[slot + 1] & spec.colorMask, profile.ledEffect);
  }
  if (p?.mode == null || p.brightness == null || p.speed == null) {
    return spec.storage === "page" ? decodePage(spec, bytes) : null;
  }
  const base = {
    effect: p.mode, brightness: p.brightness, speed: p.speed,
    direction: validDirection(spec, p.direction ?? 0), color: packedColor(p.color ?? 0xff0000),
  };
  if (spec.storage === "page") return { ...base, singleColor: p.singleColor !== 0 };
  if (spec.storage === "zone") {
    return {
      ...base, fullColor: p.singleColor === 1, bg: [p.bgR ?? 0, p.bgG ?? 0, p.bgB ?? 0],
      power: p.power ?? spec.powerOn,
    };
  }
  return null;
}

function colorIndices(spec: Lighting, index: number): [number, number, number] {
  return spec.layout === "planar"
    ? [index, index + spec.count, index + 2 * spec.count]
    : [index * 3, index * 3 + 1, index * 3 + 2];
}

export function decodeKeyColors(spec: Lighting, colors?: number[] | null) {
  if (!spec.count || !colors || colors.length !== spec.count * 3) return null;
  const map = new Map<number, string>();
  for (let i = 0; i < spec.count; i++) {
    const [r, g, b] = colorIndices(spec, i);
    if (colors[r] || colors[g] || colors[b]) map.set(i, rgbHex(colors[r], colors[g], colors[b]));
  }
  return map;
}

export function patchColors(
  spec: Lighting, bytes: number[], changes: Map<number, string>, clearAll: boolean,
) {
  if (bytes.length !== spec.count * 3) throw new Error("Invalid color table");
  const result = clearAll ? new Array<number>(bytes.length).fill(0) : [...bytes];
  for (const [index, hex] of changes) {
    if (!Number.isInteger(index) || index < 0 || index >= spec.count) throw new Error("Invalid color index");
    const [r, g, b] = colorIndices(spec, index);
    [result[r], result[g], result[b]] = hexToRgb(hex);
  }
  return result;
}
