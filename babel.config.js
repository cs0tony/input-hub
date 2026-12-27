// StyleX 编译配置：同时被 Vite 的 babel 管线（JS 转换）与
// @stylexjs/postcss-plugin（CSS 生成）读取，保证两侧一致。
// StyleX babel 插件不解析 TS/TSX 语法，需先剥离类型并显式启用 JSX 语法。
const dev = process.env.NODE_ENV !== "production";

export default {
  presets: [["@babel/preset-typescript"]],
  plugins: [
    "@babel/plugin-syntax-jsx",
    [
      "@stylexjs/babel-plugin",
      {
        dev,
        runtimeInjection: false,
        unstable_moduleResolution: { type: "commonJS" },
      },
    ],
  ],
};
