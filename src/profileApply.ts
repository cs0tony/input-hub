export const OS_WIN = 0;
export const OS_MAC = 1;
export const CURRENT_ID = "__current__";

export function equalBytes(a: number[] | null | undefined, b: number[] | null | undefined): boolean {
  return !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]);
}
