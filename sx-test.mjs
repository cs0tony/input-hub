import {createRequire} from "node:module";
const require = createRequire(import.meta.url);
const babel = createRequire(require.resolve("@stylexjs/postcss-plugin"))("@babel/core");
import fs from "node:fs";
const src = fs.readFileSync("src/App.tsx", "utf8");
try {
  const r = await babel.transformAsync(src, {
    filename: "/abs/path/src/App.tsx",
    caller: { name: "@stylexjs/postcss-plugin", platform: "web", isDev: true },
    plugins: [["@stylexjs/babel-plugin", { dev: true, runtimeInjection: false, unstable_moduleResolution: { type: "commonJS" } }]],
  });
  console.log("OK, stylex rules:", r.metadata.stylex?.length);
} catch (e) {
  console.log("FAIL:", e.message.split("\n")[0]);
}
