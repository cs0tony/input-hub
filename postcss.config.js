// StyleX PostCSS 插件：扫描 src 源码，把 @stylex 指令替换为生成的原子 CSS
import stylex from "@stylexjs/postcss-plugin";
import babelConfig from "./babel.config.js";

export default {
  plugins: [
    stylex({
      include: ["src/**/*.{ts,tsx}"],
      // 不使用 CSS 级联层：原子样式直接输出为普通规则，
      // 优先级由源码顺序保证（@stylex 指令在 global.css 末尾展开）
      useCSSLayers: false,
      babelConfig,
    }),
  ],
};
