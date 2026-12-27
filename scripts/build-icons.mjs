#!/usr/bin/env node
// 图标全量重生成流水线：pnpm icons:build
// 流程：resvg（@resvg/resvg-js）渲染 SVG 源 → tauri icon 生成全套平台图标 → 渲染托盘 template 图
//      → touch src-tauri/src/lib.rs
//
// 最后一步 touch 是关键：tauri-codegen 在宏展开时把图标字节内嵌进二进制（见
// tauri-codegen context.rs 的 app_icon MacOS&&dev 分支），cargo 不会因 icons/ 目录
// 变化而重编译 —— 不 touch 的话 dev 的 Dock 图标会一直停留在旧版本。
//
// 依赖：@resvg/resvg-js（devDependency，预编译二进制，无需系统级 SVG 工具）。
// 注意不要用 ImageMagick 内置 SVG 渲染器替代（会把透明底刷白）。
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";

const ROOT = path.resolve(import.meta.dirname, "..");
const ICONS = path.join(ROOT, "src-tauri", "icons");

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd: ROOT });
  if (r.status !== 0) {
    console.error(`✗ 命令失败: ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
}

function renderPng(svgPath, opts) {
  const svg = readFileSync(svgPath, "utf8");
  return new Resvg(svg, { fitTo: opts, background: "rgba(0,0,0,0)" })
    .render()
    .asPng();
}

for (const f of ["app-icon.svg", "tray-glyph.svg"]) {
  if (!existsSync(path.join(ICONS, f))) {
    console.error(`✗ 缺少图标源文件: icons/${f}`);
    process.exit(1);
  }
}

// 1. 应用图标源图 1024×1024（透明底）
writeFileSync(
  path.join(ICONS, "app-icon.png"),
  renderPng(path.join(ICONS, "app-icon.svg"), { mode: "width", value: 1024 }),
);

// 2. 全套平台图标（icns/ico/PNG/Win Store/iOS/Android）
run(path.join(ROOT, "node_modules", ".bin", "tauri"),
  ["icon", path.join(ICONS, "app-icon.png")]);

// 3. 托盘 template 图：黑字形 + 透明（macOS Dock 图标高度封顶 22pt，
//    44px 即 2x 分辨率；viewBox 自带边距，fitTo 高度直接得 31×44）
writeFileSync(
  path.join(ICONS, "tray.png"),
  renderPng(path.join(ICONS, "tray-glyph.svg"), { mode: "height", value: 44 }),
);

// 4. 触发 Rust 重编译（内嵌图标字节随宏展开固化在二进制里，见文件头说明）
const lib = path.join(ROOT, "src-tauri", "src", "lib.rs");
if (existsSync(lib)) {
  const now = new Date();
  utimesSync(lib, now, now);
  console.log("✓ 已 touch src-tauri/src/lib.rs（下次 tauri dev 将重编译内嵌新图标）");
} else {
  console.warn("⚠ 未找到 src-tauri/src/lib.rs，跳过 touch");
}

// 简要自检
for (const f of ["app-icon.png", "tray.png"]) {
  const b = readFileSync(path.join(ICONS, f));
  if (b.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    console.error(`✗ ${f} 不是有效 PNG`);
    process.exit(1);
  }
}
console.log("✓ 图标流水线完成");
