#!/usr/bin/env node
// i18n 键剪枝工具：从全部语言文件删除指定的两级点路径键（ns.leaf）。
// 用法：node scripts/prune-i18n.mjs ns.key [ns.key ...]
// 格式约束：2 空格缩进 + 结尾换行，与仓库 locale 文件一致；其余键的原有
// 顺序保持不变（delete 不影响键序）。键不存在则跳过。
// 防拼错：删除前先校验 en.json / zh-CN.json 源对命中全部键，未命中即报错
// 退出且不写任何文件（因此对已删过的键重跑会报错，属预期行为）。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LOCALES_DIR = new URL("../src/i18n/locales/", import.meta.url).pathname;
const keys = process.argv.slice(2);
if (keys.length === 0) {
  console.error("用法：node scripts/prune-i18n.mjs ns.key [ns.key ...]");
  process.exit(1);
}
for (const key of keys) {
  if (key.split(".").length !== 2) {
    console.error(`非法键（须为 ns.leaf 两级路径）：${key}`);
    process.exit(1);
  }
}

// 防拼错预校验：源对必须全命中，否则不动任何文件
const missed = [];
for (const key of keys) {
  const [ns, leaf] = key.split(".");
  for (const file of ["en.json", "zh-CN.json"]) {
    const data = JSON.parse(readFileSync(join(LOCALES_DIR, file), "utf8"));
    if (!data[ns] || !(leaf in data[ns])) missed.push(`${file}:${key}`);
  }
}
if (missed.length > 0) {
  console.error(`源文件未命中（键名拼写或键已删过）：\n  ${missed.join("\n  ")}`);
  process.exit(1);
}

const files = readdirSync(LOCALES_DIR).filter((f) => f.endsWith(".json")).sort();
for (const file of files) {
  const path = join(LOCALES_DIR, file);
  const data = JSON.parse(readFileSync(path, "utf8")); // 解析失败直接抛错，不写坏文件
  const removed = [];
  for (const key of keys) {
    const [ns, leaf] = key.split(".");
    if (data[ns] && leaf in data[ns]) {
      delete data[ns][leaf];
      removed.push(key);
    }
  }
  if (removed.length === 0) continue;
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
  console.log(`${file}: -${removed.length}  ${removed.join(", ")}`);
}
console.log(`完成：${files.length} 个语言文件已处理。`);
