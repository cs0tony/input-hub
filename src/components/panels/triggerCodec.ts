// A key either owns a fixed-size record or is selected in a row/column mask.
// Each [low, high] pair may refer to non-contiguous bytes in the same record.
type Pair = [number, number];
export type TriggerConfig = {
  size: number;
  enable: number;
  scale: number;
  min: number;
  max: number;
  step: number;
  values: Pair[];
  calibration?: "startStop" | "mode";
  pollRates?: Record<string, number>;
  maxOffsets?: Pair;
} & (
  | { strategy: "records"; stride: number }
  | { strategy: "bitmap"; columns: number; maskOffset: number; readOffsets: Pair }
);

type Key = { index: number };
const inRange = (n: number, end: number) => Number.isSafeInteger(n) && n >= 0 && n < end;
const offsetsValid = (pair: Pair, end: number) => Array.isArray(pair) && pair.length === 2
  && pair[0] !== pair[1] && pair.every((n) => inRange(n, end));

export function triggerConfig(input?: Record<string, unknown>): TriggerConfig | null {
  const c = input as TriggerConfig | undefined;
  if (!c || !inRange(c.size, 65537) || !c.size || !inRange(c.enable, 256)
      || ![c.scale, c.min, c.max, c.step].every(Number.isFinite) || c.scale <= 0
      || c.min < 0 || c.max <= c.min || c.step <= 0 || c.max * c.scale > 65535
      || !Array.isArray(c.values) || !c.values.length
      || c.maxOffsets && !offsetsValid(c.maxOffsets, 65536)) return null;
  if (c.strategy === "records") {
    if (!inRange(c.stride, c.size + 1) || !c.stride || c.size % c.stride !== 0) return null;
  } else if (c.strategy === "bitmap") {
    if (!inRange(c.maskOffset, c.size) || !c.maskOffset || !inRange(c.columns, c.size)
        || !c.columns || c.maskOffset + c.columns > c.size || !offsetsValid(c.readOffsets, 65536)) return null;
  } else return null;

  const used = new Set([0]); // mode
  if (c.strategy === "bitmap") {
    for (let i = 0; i < c.columns; i++) used.add(c.maskOffset + i);
  }
  for (const pair of c.values) {
    if (!offsetsValid(pair, c.strategy === "records" ? c.stride : c.size)) return null;
    for (const offset of pair) {
      if (used.has(offset)) return null;
      used.add(offset);
    }
  }
  return c;
}

export function travelOf(bytes: number[] | null, [lo, hi]: Pair, scale: number, base = 0): number {
  if (!bytes || base + Math.max(lo, hi) >= bytes.length) throw new Error("Missing travel data");
  return (bytes[base + lo] + bytes[base + hi] * 256) / scale;
}

export function keyTravelsOf(config: TriggerConfig, keys: Key[], data?: number[] | null) {
  const map = new Map<number, number>();
  if (data?.length !== config.size) return map;
  if (config.strategy === "records") {
    for (let base = 0; base < data.length; base += config.stride) {
      const down = travelOf(data, config.values[0], config.scale, base);
      if (down > 0) map.set(base / config.stride, down);
    }
  } else if (data[0] === config.enable) {
    const travel = travelOf(data, config.values[0], config.scale);
    for (const { index } of keys) {
      if (!inRange(index, config.columns * 8)) continue;
      const mask = data[config.maskOffset + index % config.columns];
      if (mask & (1 << Math.floor(index / config.columns))) map.set(index, travel);
    }
  }
  return map;
}

export function encodeTravel(config: TriggerConfig, keys: Key[], travel: number): number[] {
  if (!Number.isFinite(travel) || travel < config.min || travel > config.max) throw new Error("Invalid travel");
  const data = new Array<number>(config.size).fill(0);
  const value = Math.round(travel * config.scale);
  function write(base: number) {
    data[base] = config.enable;
    for (const [lo, hi] of config.values) {
      data[base + lo] = value & 255;
      data[base + hi] = value >>> 8;
    }
  }
  if (config.strategy === "records") {
    if (keys.some(({ index }) => !inRange(index, config.size / config.stride))) throw new Error("Invalid trigger position");
    for (let base = 0; base < data.length; base += config.stride) write(base);
  } else {
    if (!keys.length) throw new Error("Missing trigger layout");
    write(0);
    for (const { index } of keys) {
      if (!inRange(index, config.columns * 8)) throw new Error("Invalid trigger position");
      data[config.maskOffset + index % config.columns] |= 1 << Math.floor(index / config.columns);
    }
  }
  return data;
}
