import type { StoredProfile } from "../api/profiles";

// 名称、id、时间戳、读回来源和数组排列都不改变按键行为。
function content(p: StoredProfile) {
  const layers = p.layers
    .map(({ os, layer, data }) => ({ os, layer, data }))
    .sort((a, b) => a.os - b.os || a.layer - b.layer);
  // 已保存完整模式参数及灯色时，忽略界面派生值。
  let light = p.light;
  if (p.profileBytes.length && p.ledEffect?.length) {
    light = null;
  } else if (light?.color !== undefined && light.color === light.rgb) {
    // 部分编辑器同时提供等值的颜色字段。
    light = { ...light };
    delete light.rgb;
  }
  return {
    osMode: p.osMode,
    profileBytes: p.profileBytes,
    layers,
    light,
    ledEffect: p.ledEffect,
    ledColors: p.ledColors,
    triggerBytes: p.triggerBytes,
    pollRateHz: p.pollRateHz,
  };
}

function equalValue(a: unknown, b: unknown): boolean {
  if (a === b || (a == null && b == null)) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((v, i) => equalValue(v, b[i]));
  }
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) =>
    equalValue(left[key], right[key]),
  );
}

export function sameProfileContent(a: StoredProfile, b: StoredProfile): boolean {
  return equalValue(content(a), content(b));
}
