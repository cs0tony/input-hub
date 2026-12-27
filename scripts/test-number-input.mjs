// Exercise the real custom number control without a browser window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/ui/NumberInput.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  fileName: "NumberInput.tsx",
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function mount({ value = 17, min = 3, max = 300, step = 1, disabled = false, ariaLabel, syncParent = true } = {}) {
  const hooks = [];
  const changes = [];
  let cursor = 0;
  const props = { value, min, max, step, disabled, ariaLabel };
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
      return [hooks[index], (next) => {
        hooks[index] = typeof next === "function" ? next(hooks[index]) : next;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { current: initial };
      return hooks[index];
    },
    useEffect(effect, deps) {
      const index = cursor++;
      const prior = hooks[index];
      if (!prior || !deps || deps.some((value, i) => value !== prior.deps?.[i])) {
        prior?.cleanup?.();
        hooks[index] = { deps, cleanup: effect() };
      }
    },
  };
  const dependencies = {
    "react/jsx-runtime": jsx,
    react,
    "@stylexjs/stylex": { create: (styles) => styles, props: () => ({}) },
    "../../theme/tokens.stylex": { vars: {} },
    "lucide-react": new Proxy({}, { get: (_, name) => name }),
  };
  const exports = {};
  new Function("exports", "require", compiled)(exports, (id) => {
    if (!(id in dependencies)) throw new Error(`Unexpected dependency: ${id}`);
    return dependencies[id];
  });
  function nodes(element) {
    if (Array.isArray(element)) return element.flatMap(nodes);
    return element?.props ? [element, ...nodes(element.props.children)] : [];
  }
  function render() {
    cursor = 0;
    const tree = exports.default({ ...props, onChange: (next) => {
      changes.push(next);
      if (syncParent) props.value = next;
    } });
    const input = nodes(tree).find((node) => node.type === "input");
    if (input?.ref) input.ref.current = { blur() {}, select() {} };
    return nodes(tree);
  }
  return {
    changes,
    get root() { return render()[0].props; },
    get input() { return render().find((node) => node.type === "input").props; },
    get buttons() { return render().filter((node) => node.type === "button").map((node) => node.props); },
    setValue(next) { props.value = next; },
  };
}

const input = mount({ ariaLabel: "Scan interval" });
assert.equal(input.input.type, "text", "The control must not use the browser's native number spinner");
assert.equal(input.input.role, "spinbutton");
assert.equal(input.input["aria-label"], "Scan interval");
assert.equal(input.input["aria-valuemin"], 3);
assert.equal(input.input["aria-valuemax"], 300);
assert.equal(input.input["aria-valuenow"], 17);
assert.equal(input.buttons.length, 2, "The control provides its own up/down buttons");
assert.deepEqual(input.buttons.map((button) => button["aria-label"]), ["Scan interval +1", "Scan interval -1"]);
input.buttons[0].onClick();
assert.deepEqual(input.changes, [18]);
input.buttons[1].onClick();
assert.deepEqual(input.changes, [18, 17]);

const rapid = mount({ syncParent: false });
const up = rapid.buttons[0];
up.onClick();
up.onClick();
assert.deepEqual(rapid.changes, [18, 19], "Rapid clicks must accumulate before the parent rerenders");

const draftStep = mount({ syncParent: false });
draftStep.input.onChange({ target: { value: "25" } });
draftStep.buttons[0].onClick();
assert.deepEqual(draftStep.changes, [26], "The up button steps from the typed draft");

const typed = mount();
typed.input.onChange({ target: { value: "999" } });
assert.equal(typed.input.value, "999");
typed.root.onBlur({ currentTarget: { contains: () => false }, relatedTarget: null });
assert.deepEqual(typed.changes, [300], "Typed values are clamped on commit");

const keyboard = mount({ step: 2 });
let prevented = 0;
keyboard.input.onKeyDown({ key: "ArrowUp", preventDefault() { prevented++; } });
keyboard.input.onKeyDown({ key: "ArrowDown", preventDefault() { prevented++; } });
assert.deepEqual(keyboard.changes, [19, 17]);
assert.equal(prevented, 2);

const enter = mount();
enter.input.onChange({ target: { value: "-8" } });
enter.input.onKeyDown({ key: "Enter", preventDefault() {} });
assert.deepEqual(enter.changes, [3], "Enter commits and clamps typed values");

const escape = mount();
escape.input.onChange({ target: { value: "25" } });
escape.input.onKeyDown({ key: "Escape", preventDefault() {} });
assert.equal(escape.input.value, "17", "Escape discards the draft");
assert.deepEqual(escape.changes, []);

const low = mount({ value: 3 });
assert.equal(low.buttons[1].disabled, true, "Down is unavailable at the minimum");
const high = mount({ value: 300 });
assert.equal(high.buttons[0].disabled, true, "Up is unavailable at the maximum");

const blocked = mount({ disabled: true });
assert.equal(blocked.input.disabled, true);
assert.ok(blocked.buttons.every((button) => button.disabled));

// MacroPanel uses onChange without an ariaLabel.
const withoutLabel = mount();
assert.equal(withoutLabel.buttons.length, 2);
withoutLabel.buttons[0].onClick();
assert.deepEqual(withoutLabel.changes, [18]);

console.log("Custom number input checks passed.");
