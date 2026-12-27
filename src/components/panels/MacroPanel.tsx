import { useProfileBusy } from "./useProfileBusy";
import * as stylex from "@stylexjs/stylex";
import { Fragment, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readMacroSlot } from "../../api/device";
import { arrangeMacroImport, loadMacros, macroBindings, sameActions, saveMacros } from "../../store/macroStore";
import type { ConnectResult } from "../../api/device";
import {
  profileKey,
  type StoredMacro,
  type StoredMacroAction,
} from "../../api/profiles";
import {
  isModifierKey,
  serializeMacroArea,
  serializeOne,
  serializeSlot,
  validDirectoryDelays,
} from "../../macroformat";
import { BASIC_KEYCODES, eventCodeToUsage, usageLabel } from "../../keycodes";
import Button from "../ui/Button";
import ConfirmDialog, { dialogStyles } from "../ui/Dialog";
import NumberInput from "../ui/NumberInput";
import ScrollArea from "../ui/ScrollArea";
import SelectBox from "../ui/Select";
import { Busy, Hint, panelStyles } from "../ui/bits";
import { Plus, Trash2 } from "lucide-react";
import { vars } from "../../theme/tokens.stylex";
import { useProfileStore } from "../../store/profileStore";

// 在这里编辑宏定义，触发方式由键位绑定决定。

const styles = stylex.create({
  // 定高工作台：页面根节点有意不包 <ScrollArea>——内部列表靠 flex:1 拿到高度约束，
  // 包了会让列表失去约束、整页滚动破坏布局；仅宏列表/动作列表两个内部滚动容器
  // 用 <ScrollArea> 悬浮滚动条（见 App.tsx content 的兜底滚动注释）
  root: { display: "flex", flexGrow: 1, minHeight: 0, gap: 16, padding: 16 },
  sidebar: { width: 220, flexShrink: 0, display: "flex", flexDirection: "column", gap: 8 },
  sidebarHead: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  listTitle: { margin: 0, fontSize: 14, fontWeight: 700, color: vars.colorFg },
  count: { fontSize: 12, color: vars.colorFgDim },
  item: (active: boolean) => ({
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "8px 10px",
    borderRadius: 8,
    fontSize: 13,
    cursor: "pointer",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: active ? vars.colorAccent : vars.colorBorder,
    color: vars.colorFg,
    backgroundColor: active ? vars.colorBgHover : "transparent",
  }),
  emptyBadge: {
    fontSize: 10,
    color: vars.colorWarning,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorWarning,
    borderRadius: 6,
    padding: "1px 5px",
    flexShrink: 0,
  },
  textInput: {
    padding: "6px 10px",
    fontSize: 13,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    backgroundColor: vars.colorBg,
    color: vars.colorFg,
    outline: "none",
    minWidth: 140,
  },
  textArea: {
    width: "100%",
    minHeight: 140,
    resize: "vertical",
    padding: 8,
    fontFamily: "monospace",
    fontSize: 12,
    lineHeight: 1.5,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars.colorBorder,
    backgroundColor: vars.colorBg,
    color: vars.colorFg,
    outline: "none",
    whiteSpace: "pre-wrap",
    textWrap: "wrap",
    overflowX: "auto",
  },
  descList: {
    margin: "10px 0 0",
    padding: 0,
    listStyle: "none",
    fontSize: 12,
    lineHeight: 1.7,
    color: vars.colorFgDim,
  },
  errText: { marginTop: 6, fontSize: 12, color: vars.colorWarning },
  recBar: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  // 胶囊分段单选组：无边框，靠胶囊底色（凸起色）与页面底色区分；选中项字体用主题色，
  // 分隔线不顶边，按下瞬间 2px 胶囊形内描边（pressRing 随主题）
  recSeg: {
    display: "flex",
    alignItems: "center",
    borderRadius: vars.radiusPill,
    backgroundColor: vars.colorBgRaised,
    padding: "2px",
  },
  recSegItem: (selected: boolean) => ({
    appearance: "none",
    border: "none",
    backgroundColor: "transparent",
    borderRadius: vars.radiusPill,
    padding: "5px 14px",
    fontSize: 12,
    lineHeight: 1.5,
    cursor: "pointer",
    color: selected ? vars.colorAccent : vars.colorFgDim,
    outline: "none",
    ":active": { boxShadow: vars.pressRing },
  }),
  recSegDivider: {
    width: 2,
    alignSelf: "stretch",
    margin: "5px 0",
    backgroundColor: vars.colorSegDivider,
  },
  captureInput: (capturing: boolean) => ({
    minWidth: 120,
    textAlign: "center",
    borderColor: capturing ? vars.colorAccent : vars.colorBorder,
    color: capturing ? vars.colorAccent : vars.colorFg,
    cursor: capturing ? "default" : "pointer",
  }),
  main: { display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0, minHeight: 0, gap: 12 },
  actionRow: (selected: boolean) => ({
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
    padding: "4px 6px",
    borderRadius: 8,
    cursor: "default",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: selected ? vars.colorAccent : "transparent",
    backgroundColor: selected ? vars.colorBgHover : "transparent",
  }),
  rowIndex: { fontSize: 11, color: vars.colorFgFaint, width: 18, textAlign: "right", flexShrink: 0 },
  insertBar: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
    padding: "10px 12px",
    borderRadius: vars.radiusMd,
    backgroundColor: vars.colorBgPanel,
  },
});

interface Props {
  session: ConnectResult;
}

const MOUSE_KEYS = [
  { key: 1, labelKey: "macro.mouseLeft" },
  { key: 2, labelKey: "macro.mouseRight" },
  { key: 4, labelKey: "macro.mouseMiddle" },
  { key: 8, labelKey: "macro.mouseBack" },
  { key: 16, labelKey: "macro.mouseForward" },
];
const WHEEL_KEYS = [
  { key: 1, labelKey: "macro.wheelUp" },
  { key: 0, labelKey: "macro.wheelDown" },
];

/** 普通键和修饰键共用「按键」选项。已有的光标或滚轮动作保留其类型供编辑。 */
function typeOptions(keyType: number): Array<{ value: number; labelKey: string }> {
  const opts = [
    { value: 0, labelKey: "macro.typeKey" },
    { value: 2, labelKey: "macro.typeMouse" },
  ];
  if (keyType === 3) opts.push({ value: 3, labelKey: "macro.typeCursorX" });
  if (keyType === 4) opts.push({ value: 4, labelKey: "macro.typeCursorY" });
  if (keyType === 5) opts.push({ value: 5, labelKey: "macro.typeWheel" });
  return opts;
}

export default function MacroPanel({ session }: Props) {
  const { t } = useTranslation();
  const id = session.sessionId;
  const spec = session.profile.capabilities.macros!;
  const storage = spec?.storage;
  const deviceKey = profileKey(session.profile);
  const bank = useProfileStore((s) => s.deviceSlotIndex) ?? 0;
  const saved = useRef<StoredMacro[]>([]);
  const [pendingWrite, setPendingWrite] = useState<StoredMacro[] | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [importPending, setImportPending] = useState(false);
  const supported = !!spec;
  const slotCap = spec?.definitions ?? spec?.slots ?? null;
  const capacity = spec?.blockBytes ?? 0;
  const [macros, setMacros] = useState<StoredMacro[]>([]);
  const [sel, setSel] = useState(0);
  const [selAction, setSelAction] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  useProfileBusy(!!busy);
  const [msg, setMsg] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  // 删除宏的二次确认：记录待删索引，确认后走 removeMacro
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // 插入事件时，用 keydown 捕获键盘按键，用 mousedown 捕获鼠标按键。
  const [evPos, setEvPos] = useState<"before" | "after">("after");
  const [evKind, setEvKind] = useState<"keyboard" | "mouse" | "delay">("keyboard");
  const [evDelayMs, setEvDelayMs] = useState(50);
  const [capKey, setCapKey] = useState<number | null>(null); // 捕获到的键盘 HID usage
  const [capMouse, setCapMouse] = useState<number | null>(null); // 捕获到的鼠标 HID usage
  const [capturingKind, setCapturingKind] = useState<"keyboard" | "mouse" | null>(null);
  // 全局右键菜单屏蔽需要读"当前捕获态"与"捕获刚结束的宽限期"，走 ref 供 mount-once 监听器使用
  const capturingKindRef = useRef<"keyboard" | "mouse" | null>(null);
  const mouseMenuGraceUntilRef = useRef(0);
  const captureInputRef = useRef<HTMLInputElement>(null);
  const [nameDialog, setNameDialog] = useState(false);
  const [newName, setNewName] = useState("");
  // 在弹窗中编辑当前宏的 JSON 草稿，校验通过后再应用。
  const [textDialog, setTextDialog] = useState(false);
  const [textValue, setTextValue] = useState("");
  const [textErr, setTextErr] = useState("");
  // 录制延迟可使用实测间隔、默认的 30 ms 或自定义固定值。
  const [recording, setRecording] = useState(false);
  const [recDelayMode, setRecDelayMode] = useState<"record" | "default" | "fix">("record");
  const [recFixMs, setRecFixMs] = useState(30);
  const recordingRef = useRef(false);
  const recLastMsRef = useRef(0);
  const recLastKeyRef = useRef<number | null>(null);
  const recLastBtnRef = useRef(-1);

  function setArmed(kind: "keyboard" | "mouse" | null) {
    capturingKindRef.current = kind;
    setCapturingKind(kind);
  }

  useEffect(() => {
    recordingRef.current = recording;
  }, [recording]);

  // 鼠标捕获期间（及结束后 500ms 宽限）或宏录制期间全局屏蔽右键菜单：
  // 右键捕获会在 mousedown 里 blur 并退出捕获态，而 contextmenu 在其后才触发，
  // 仅按捕获态判断会漏拦——宽限期保证菜单不会在捕获刚结束时冒出来
  useEffect(() => {
    const suppress = (e: MouseEvent) => {
      if (
        capturingKindRef.current === "mouse" ||
        recordingRef.current ||
        Date.now() < mouseMenuGraceUntilRef.current
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("contextmenu", suppress, true);
    return () => document.removeEventListener("contextmenu", suppress, true);
  }, []);

  // 每次录到按下或弹起事件时，将间隔写入上一个动作的 delayMs。
  useEffect(() => {
    if (!recording) return;
    const clampDelay = (ms: number) => Math.max(0, Math.min(0xfffff, Math.round(ms)));
    const modeDelay = () =>
      recDelayMode === "record"
        ? Date.now() - recLastMsRef.current
        : recDelayMode === "default"
          ? 30
          : recFixMs;
    const appendActions = (build: (actions: StoredMacroAction[]) => void) =>
      setMacros((prev) =>
        prev.map((m, i) => {
          if (i !== sel) return m;
          const actions = [...m.actions];
          build(actions);
          return { ...m, actions };
        }),
      );
    const pushKey = (usage: number, action: 0 | 1) => {
      const d = clampDelay(modeDelay());
      appendActions((actions) => {
        if (d > 0 && actions.length > 0)
          actions[actions.length - 1] = { ...actions[actions.length - 1], delayMs: d };
        actions.push({ action, keyType: isModifierKey(usage) ? 1 : 0, key: usage, delayMs: 0 });
      });
    };
    // 打字/操作落在表单控件里（如固定延迟输入框、自定义下拉触发器）时不入宏，也吃掉按键
    const keyFromUi = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      return !!el && !!el.closest("input,[role=combobox],textarea,[contenteditable]");
    };
    const onKeydown = (e: KeyboardEvent) => {
      const usage = eventCodeToUsage(e.code);
      if (usage === null || keyFromUi(e)) return;
      e.preventDefault();
      if (usage === recLastKeyRef.current) return; // 忽略长按产生的连续重复按键。
      pushKey(usage, 0);
      recLastKeyRef.current = usage;
      recLastMsRef.current = Date.now();
    };
    const onKeyup = (e: KeyboardEvent) => {
      const usage = eventCodeToUsage(e.code);
      if (usage === null || keyFromUi(e)) return;
      e.preventDefault();
      pushKey(usage, 1);
      recLastKeyRef.current = null;
      recLastMsRef.current = Date.now();
    };
    // 忽略对表单控件和录制按钮的点击。
    const fromUi = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      return !!el && !!el.closest("button,input,select,textarea,label,[role=button]");
    };
    const pushMouse = (usage: number, action: 0 | 1) => {
      const d = clampDelay(modeDelay());
      appendActions((actions) => {
        if (d > 0 && actions.length > 0)
          actions[actions.length - 1] = { ...actions[actions.length - 1], delayMs: d };
        actions.push({ action, keyType: 2, key: usage, delayMs: 0 });
      });
    };
    const onMousedown = (e: MouseEvent) => {
      if (fromUi(e)) return;
      if (e.button > 4) return; // 仅录制左键、中键、右键和两个侧键。
      if (e.button >= 2) e.preventDefault(); // 阻止右键菜单和侧键导航。
      const usage =
        e.button === 0 ? 1 : e.button === 1 ? 4 : e.button === 2 ? 2 : e.button === 3 ? 8 : 16;
      if (usage === recLastBtnRef.current) return; // 忽略连续重复的按下事件。
      pushMouse(usage, 0);
      recLastBtnRef.current = usage;
      recLastMsRef.current = Date.now();
    };
    const onMouseup = (e: MouseEvent) => {
      if (fromUi(e)) return;
      if (e.button > 4) return;
      if (e.button >= 2) e.preventDefault();
      const usage =
        e.button === 0 ? 1 : e.button === 1 ? 4 : e.button === 2 ? 2 : e.button === 3 ? 8 : 16;
      pushMouse(usage, 1);
      recLastBtnRef.current = -1;
      recLastMsRef.current = Date.now();
    };
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("keyup", onKeyup);
    document.addEventListener("mousedown", onMousedown);
    document.addEventListener("mouseup", onMouseup);
    return () => {
      document.removeEventListener("keydown", onKeydown);
      document.removeEventListener("keyup", onKeyup);
      document.removeEventListener("mousedown", onMousedown);
      document.removeEventListener("mouseup", onMouseup);
    };
  }, [recording, recDelayMode, recFixMs, sel]);

  const defaultName = (n: number) =>
    storage === "directory" ? `M${n}` : storage === "slots" ? `Macro${n}` : `Macro ${n}`;

  // 鼠标捕获期间全局屏蔽右键菜单（capture 阶段拦截，避免以下三种情况漏出菜单）：
  // 1) 右键点击输入框本身；2) 捕获后 blur 已置空状态、随后才触发的 contextmenu；
  // 3) 第一次右键点击恰好是聚焦动作（聚焦先于捕获态生效）
  useEffect(() => {
    if (capturingKind !== "mouse") return;
    const suppress = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("contextmenu", suppress, true);
    return () => document.removeEventListener("contextmenu", suppress, true);
  }, [capturingKind]);

  function seedIfEmpty(list: StoredMacro[]): StoredMacro[] {
    if (list.length > 0) return list;
    if (storage === "global") return [{ name: "Default Macro", actions: [] }];
    if (storage === "directory")
      return Array.from({ length: spec.slots }, (_, i) => ({ name: `M${i + 1}`, actions: [] }));
    return list;
  }

  function slotDefinitions(list: StoredMacro[]): StoredMacro[] {
    const reserved = new Set<number>();
    for (const macro of list) {
      const id = macro.definitionId;
      if (id != null && Number.isInteger(id) && id >= 0 && id < spec.definitions) reserved.add(id);
    }
    const used = new Set<number>();
    return list.map((macro, index) => {
      const candidates = [macro.definitionId, macro.slot, index];
      let id = candidates.find((candidate) =>
        candidate != null && Number.isInteger(candidate) && candidate >= 0 && candidate < spec.definitions
          && !used.has(candidate) && (candidate === macro.definitionId || !reserved.has(candidate)));
      if (id == null) id = Array.from({ length: spec.definitions }, (_, n) => n).find((n) => !used.has(n) && !reserved.has(n));
      if (id == null) throw new Error(t("macro.capReached", { cap: spec.definitions }));
      used.add(id);
      return { name: macro.name, actions: macro.actions, definitionId: id };
    });
  }

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    setBusy(t("macro.reading"));
    void loadMacros(session, bank).then(({ list, readError, cacheError }) => {
      if (cancelled) return;
      const loaded = seedIfEmpty(storage === "slots" ? slotDefinitions(list) : list);
      saved.current = loaded;
      setMacros(loaded);
      setReadFailed(!!readError);
      setSel(0);
      setSelAction(null);
      setMsg(readError ? `${t("macro.autoReadFailed")}: ${readError}` : cacheError ?? t("macro.readDone", { count: list.length }));
    }).catch(error => {
      if (!cancelled) {
        setReadFailed(true);
        setMsg(String(error));
      }
    }).finally(() => { if (!cancelled) setBusy(""); });
    return () => { cancelled = true; };
  }, [id, deviceKey, bank]);

  const current = macros[sel] ?? null;

  function updateCurrent(next: StoredMacro) {
    setMacros((prev) => prev.map((m, i) => (i === sel ? next : m)));
  }

  /** 校验槽位/容量；返回错误文案或 null */
  function validateForDevice(list: StoredMacro[]): string | null {
    if (slotCap !== null && list.length > slotCap) return t("macro.capReached", { cap: slotCap });
    if (storage === "global") {
      const area = serializeMacroArea(list, session.profile);
      if (!area) {
        const used = spec.directoryStride * list.length + list.reduce((s, m) => s + serializeOne(m, session.profile).length, 0);
        return t("macro.capacityExceeded", { cap: capacity, used });
      }
    }
    if (storage === "directory") {
      if (list.length !== spec.slots) return t("profile.incompleteMacroSlots");
      if (!validDirectoryDelays(list, session.profile)) return t("macro.entryDelayInvalid");
      const used = spec.dataOffset + list.reduce((sum, m) => sum + m.actions.filter(a=>a.action>=0).length * spec.record.size, 0);
      if (used > capacity) return t("macro.capacityExceeded", { cap: capacity, used });
    }
    if (storage === "slots") {
      for (const m of list) {
        try {
          serializeSlot({ ...m, slot: null, repeat: 1, slotTriggerType: 0, slotHeader: null }, 0, session.profile);
        } catch (e) {
          return e instanceof Error ? e.message : t("macro.writeFailed");
        }
      }
    }
    return null;
  }

  /** 独立绑定槽的宏定义仅存本地，实际绑定时再写入设备。 */
  async function save(list: StoredMacro[] = macros, confirmed = false) {
    if (readFailed && storage !== "slots") {
      setMsg(t("common.readFailed"));
      return;
    }
    let err;
    try {
      err = validateForDevice(list);
    } catch (error) {
      setMsg(String(error));
      return;
    }
    if (err) {
      setMsg(err);
      return;
    }
    if (!confirmed && storage !== "slots") {
      const { currentProfile, profiles } = useProfileStore.getState();
      const affected = [currentProfile, ...profiles].some(profile =>
        profile && macroBindings(session.profile, profile.layers).some(({ entry }) => {
          const i = entry.macroIndex;
          return i != null && (saved.current[i] || list[i]) && !sameActions(saved.current[i], list[i]);
        }),
      );
      if (affected) {
        setPendingWrite(list);
        return;
      }
    }
    setBusy(t("macro.writing"));
    try {
      const definitions = storage === "slots" ? slotDefinitions(list) : list;
      await saveMacros(session, bank, definitions);
      setImportPending(false);
      saved.current = definitions;
      setMacros(definitions);
      if (storage === "slots") {
        setMsg(t("macro.savedLocal"));
        return;
      }
      const empties = list.filter((m) => m.actions.length === 0).length;
      setMsg(
        empties > 0
          ? `${t("macro.savedAndWritten")} · ${t("macro.emptyHint", { count: empties })}`
          : t("macro.savedAndWritten"),
      );
    } catch (e) {
      setMsg(`${e}`);
    } finally {
      setBusy("");
    }
  }

  async function readFromDevice() {
    setBusy(t("macro.reading"));
    try {
      const { list, readError, cacheError } = await loadMacros(session, bank, true);
      if (readError) throw new Error(readError);
      let seeded: StoredMacro[];
      let conflicts = 0;
      if (storage === "slots") {
        const merged = slotDefinitions(macros);
        for (const macro of list) {
          const index = merged.findIndex((item) => item.definitionId === macro.definitionId);
          if (index >= 0) {
            if (!sameActions(merged[index], macro)) conflicts++;
          } else {
            merged.push(macro);
          }
        }
        seeded = slotDefinitions(merged);
      } else {
        seeded = seedIfEmpty(list);
      }
      setMacros(seeded);
      setSel(0);
      setSelAction(null);
      if (storage === "slots") await saveMacros(session, bank, seeded);
      setImportPending(false);
      saved.current = seeded;
      setReadFailed(false);
      setMsg(cacheError ?? (conflicts
        ? `${t("macro.readDone", { count: list.length })} · ${t("macro.deviceConflicts", { count: conflicts })}`
        : t("macro.readDone", { count: list.length })));
    } catch (e) {
      setMsg(`${e}`);
    } finally {
      setBusy("");
    }
  }

  // 全局宏区删除后保留空位。新建时优先复用，不移动后续宏的编号。
  const vacant = storage === "global" ? macros.findIndex(m => !m.name && !m.actions.length) : -1;
  const nextIndex = vacant < 0 ? macros.length : vacant;
  async function openNewMacroDialog() {
    if (slotCap !== null && nextIndex >= slotCap) {
      setMsg(t("macro.capReached", { cap: slotCap }));
      return;
    }
    try {
      if (storage === "slots") setBusy(t("macro.reading"));
      const number = storage === "slots" ? (await nextFreeSlotDefinitionId()) + 1 : nextIndex + 1;
      setNewName(defaultName(number));
      setNameDialog(true);
    } catch (error) {
      setMsg(`${error}`);
    } finally {
      setBusy("");
    }
  }

  /** 独立物理槽的定义在绑定键位时写入设备。 */
  async function confirmNewMacro() {
    if (slotCap !== null && nextIndex >= slotCap) {
      setNameDialog(false);
      setMsg(t("macro.capReached", { cap: slotCap }));
      return;
    }
    let definitionId: number | null = null;
    try {
      if (storage === "slots") definitionId = await nextFreeSlotDefinitionId();
    } catch (error) {
      setMsg(`${error}`);
      return;
    }
    const name = newName.trim() || defaultName(definitionId === null ? nextIndex + 1 : definitionId + 1);
    const next = [...macros];
    next[nextIndex] = {
      name,
      actions: [],
      ...(definitionId === null ? {} : { definitionId }),
    };
    setMacros(next);
    setSel(nextIndex);
    setSelAction(null);
    setNameDialog(false);
    if (!importPending) await save(next);
  }

  async function nextFreeSlotDefinitionId(): Promise<number> {
    const used = new Set(slotDefinitions(macros).map((m) => m.definitionId));
    // 本地预设只引用物理槽，设备上仍在使用的定义 ID 不能重新分配。
    for (let slot = 0; slot < spec.slots; slot++) {
      const block = await readMacroSlot(id, slot);
      if (!block || block.length !== spec.blockBytes) throw new Error(t("common.readFailed"));
      if (block[spec.lengthOffset] > 0) used.add(block[spec.idOffset] & ~spec.duplicateMask);
    }
    for (let i = 0; i < spec.definitions; i++) if (!used.has(i)) return i;
    throw new Error(t("macro.capReached", { cap: spec.definitions }));
  }

  /** 导入草稿在点击保存之前仅在编辑器内修改。 */
  function removeMacro(i: number) {
    if (recording || busy) return;
    if (storage !== "slots") {
      const next = macros.map((m, j) => j === i
        ? { name: storage === "global" ? "" : m.name, actions: [] } : m);
      setSelAction(null);
      if (importPending) setMacros(next);
      else void save(next, true);
      return;
    }
    const next = macros.filter((_, j) => j !== i);
    setMacros(next);
    if (sel >= next.length) setSel(Math.max(0, next.length - 1));
    setSelAction(null);
    if (!importPending) void save(next);
  }

  function clearCurrent() {
    if (!current || recording) return;
    updateCurrent({ ...current, actions: [] });
    setSelAction(null);
    setConfirmClear(false);
  }

  /** 将当前宏的动作数组转换为可编辑的 JSON 文本。 */
  function macroToText(m: StoredMacro): string {
    return JSON.stringify(
      m.actions.map((a, i) => ({
        action: a.action,
        type: a.keyType,
        delay: a.delayMs,
        key: a.key,
        index: i,
      })),
    );
  }

  function openTextDialog() {
    if (!current) return;
    setTextValue(macroToText(current));
    setTextErr("");
    setTextDialog(true);
  }

  /** 校验失败时保留弹窗和输入内容，方便修正。 */
  function applyMacroText() {
    if (!current) return;
    let arr: unknown;
    try {
      arr = JSON.parse(textValue);
    } catch {
      setTextErr(t("macro.textInvalid", { err: "JSON" }));
      return;
    }
    if (!Array.isArray(arr)) {
      setTextErr(t("macro.textInvalid", { err: "not an array" }));
      return;
    }
    try {
      const parsed = (arr as Record<string, unknown>[]).map((it, i) => {
        const num = (k: string, lo: number, hi: number) => {
          const v = Math.round(Number(it[k]));
          if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`#${i} ${k}`);
          return v;
        };
        const action = num("action", -1, 1);
        const key = num("key", 0, 0xffff);
        const keyType = num("type", 0, 7);
        const delayMs = num("delay", 0, 0xfffff);
        const idx = Number(it.index);
        return {
          action,
          // 按 HID 键值识别标为普通按键的修饰键。
          keyType: keyType === 0 && isModifierKey(key) ? 1 : keyType,
          key,
          delayMs,
          index: Number.isFinite(idx) ? idx : i,
        };
      });
      // index 仅用于排序，缺失时使用动作在输入数组中的位置。
      parsed.sort((a, b) => a.index - b.index);
      const actions: StoredMacroAction[] = parsed.map(({ index, ...a }) => a);
      updateCurrent({ ...current, actions });
      setTextDialog(false);
      setMsg(t("macro.textApplied", { count: actions.length }));
    } catch (e) {
      setTextErr(t("macro.textInvalid", { err: `${e instanceof Error ? e.message : e}` }));
    }
  }

  /** 每次开始录制时重置计时和去重状态。 */
  function toggleRecord() {
    if (!current && !recording) return;
    if (!recording) {
      recLastMsRef.current = Date.now();
      recLastKeyRef.current = null;
      recLastBtnRef.current = -1;
    }
    setRecording((r) => !r);
  }

  /** 独立物理槽按定义编号导出，其他宏区保留完整列表及空位。 */
  function toOfficialMacro(m: StoredMacro, mi: number) {
    return {
      name: m.name,
      repeat: storage === "slots" ? 1 : m.repeat ?? 1,
      index: mi,
      slot: storage === "slots" ? undefined : m.slot ?? undefined,
      definitionId: storage === "slots" ? m.definitionId ?? undefined : undefined,
      actions: m.actions.map((a, ai) => ({
        action: a.action,
        type: a.keyType,
        delay: a.delayMs,
        key: a.key,
        index: ai,
      })),
    };
  }

  function exportMacros() {
    const official = macros.map((m, mi) => toOfficialMacro(m, mi));
    const blob = new Blob([JSON.stringify(official, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${deviceKey}-macros.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importMacros(file: File) {
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      let raw: Record<string, unknown>[];
      if (Array.isArray(parsed)) {
        raw = parsed as Record<string, unknown>[];
      } else if (
        parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as Record<string, unknown>).macroList)
      ) {
        raw = (parsed as { macroList: Record<string, unknown>[] }).macroList;
      } else if (
        parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as Record<string, unknown>).actions)
      ) {
        raw = [parsed as Record<string, unknown>];
      } else {
        throw new Error("bad json");
      }
      const single = raw.length === 1 && (storage === "directory" || !Array.isArray(parsed));
      let list: StoredMacro[] = raw.map((it, i) => {
        if (!it || !Array.isArray(it.actions)) throw new Error(t("common.readFailed"));
        const acts = it.actions;
        return {
          name: typeof it.name === "string" ? it.name : defaultName(i + 1),
          repeat: typeof it.repeat === "number" ? it.repeat : 1,
          slot: typeof it.slot === "number" ? it.slot : !single && typeof it.index === "number" ? it.index : null,
          definitionId: typeof it.definitionId === "number" ? it.definitionId : null,
          actions: acts.map((a) => {
            const o = a as Record<string, unknown>;
            const num = (k: string, d: number) => (typeof o[k] === "number" ? (o[k] as number) : d);
            return {
              action: num("action", 0),
              keyType: num("type", num("keyType", 0)),
              key: num("key", 0),
              delayMs: Math.max(0, Math.round(num("delay", num("delayMs", 30)))),
            };
          }),
        };
      });
      if (slotCap !== null && list.length > slotCap) {
        list = list.slice(0, slotCap);
        setMsg(t("macro.importTrimmed", { cap: slotCap }));
      }
      list = storage === "slots"
        ? slotDefinitions(list)
        : arrangeMacroImport(session.profile, macros, list, sel, single);
      setImportPending(true);
      setMacros(list);
      setSel(single ? Math.min(sel, Math.max(0, list.length - 1)) : 0);
      setSelAction(null);
      if (slotCap === null || list.length <= slotCap) setMsg(t("macro.imported", { count: list.length }));
    } catch (e) {
      setMsg(`${e}`);
    }
  }

  function mouseUsageLabel(usage: number): string {
    const hit = MOUSE_KEYS.find((k) => k.key === usage);
    return hit ? t(hit.labelKey) : `0x${usage.toString(16)}`;
  }

  function captureLabel(): string {
    if (capturingKind === "keyboard") return t("macro.pressAnyKey");
    if (capturingKind === "mouse") return t("macro.pressAnyMouse");
    if (evKind === "keyboard") return capKey !== null ? usageLabel(capKey) : t("macro.clickToCapture");
    if (evKind === "mouse") return capMouse !== null ? mouseUsageLabel(capMouse) : t("macro.clickToCapture");
    return "";
  }

  /** 手动插入键盘或鼠标事件时，成对添加按下和弹起动作，每个动作默认延迟 30 ms。 */
  function insertFromForm() {
    if (!current || recording) return;
    let events: StoredMacroAction[];
    if (evKind === "delay") {
      events = [{ action: -1, keyType: 0, key: 0, delayMs: evDelayMs }];
    } else {
      const key = evKind === "keyboard" ? (capKey ?? 0x04) : (capMouse ?? 1);
      const keyType = evKind === "keyboard" ? (isModifierKey(key) ? 1 : 0) : 2;
      events = [
        { action: 0, keyType, key, delayMs: 30 },
        { action: 1, keyType, key, delayMs: 30 },
      ];
    }
    // 位置基准 = 选中的事件行；未选中时「此前」= 列表最前，「此后」= 追加到末尾
    const at =
      selAction === null
        ? evPos === "before"
          ? 0
          : current.actions.length
        : evPos === "before"
          ? selAction
          : selAction + 1;
    const actions = [...current.actions];
    actions.splice(at, 0, ...events);
    updateCurrent({ ...current, actions });
    setSelAction(at);
  }

  function patchAction(ai: number, patch: Partial<StoredMacroAction>) {
    if (!current || recording) return;
    const actions = [...current.actions];
    actions[ai] = { ...actions[ai], ...patch };
    updateCurrent({ ...current, actions });
  }

  function moveAction(ai: number, dir: -1 | 1) {
    if (!current || recording) return;
    const to = ai + dir;
    if (to < 0 || to >= current.actions.length) return;
    const actions = [...current.actions];
    [actions[ai], actions[to]] = [actions[to], actions[ai]];
    updateCurrent({ ...current, actions });
    setSelAction(to);
  }

  function removeAction(ai: number) {
    if (!current || recording) return;
    updateCurrent({ ...current, actions: current.actions.filter((_, j) => j !== ai) });
    setSelAction(null);
  }

  function appendAction() {
    if (!current || recording) return;
    const actions = [...current.actions];
    if (evKind === "delay") {
      actions.push({ action: -1, keyType: 0, key: 0, delayMs: evDelayMs });
    } else {
      const key = evKind === "keyboard" ? (capKey ?? 0x04) : (capMouse ?? 1);
      const keyType = evKind === "keyboard" ? (isModifierKey(key) ? 1 : 0) : 2;
      actions.push({ action: 0, keyType, key, delayMs: 30 });
      actions.push({ action: 1, keyType, key, delayMs: 30 });
    }
    updateCurrent({ ...current, actions });
    setSelAction(actions.length - 1);
  }

  if (!supported) {
    return (
      <div {...stylex.props(panelStyles.page)}>
        <Hint>{t("macro.unsupported")}</Hint>
      </div>
    );
  }

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.sidebar)}>
        <div {...stylex.props(styles.sidebarHead)}>
          <h2 {...stylex.props(styles.listTitle)}>{t("macro.listTitle")}</h2>
          <span {...stylex.props(styles.count)}>{storage === "directory"
            ? `${macros.filter((m) => m.actions.length > 0).length}/${slotCap}`
            : storage === "slots" ? macros.length
            : slotCap !== null ? `${macros.length}/${slotCap}` : macros.length}</span>
        </div>
        {storage !== "directory" && (
          <Button size="sm" onClick={() => void openNewMacroDialog()} disabled={!!busy || recording}>
            <Plus size={13} /> {t("macro.new")}
          </Button>
        )}
        {/* 宏列表：滚动改由 <ScrollArea> 接管（Root 自带 flex:1+minHeight:0），
            gap 移到内层 div——Viewport 的 table 包装层不吃 flex gap */}
        <ScrollArea>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {macros.map((m, i) => (
              <div
                key={i}
                onClick={() => {
                  if (recording) return; // 避免把同一段录制写入多个宏。
                  setSel(i);
                  setSelAction(null);
                }}
                {...stylex.props(styles.item(i === sel))}
              >
                <span style={{ flexGrow: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {m.name || defaultName(i + 1)}
                </span>
                {m.actions.length === 0 && <span {...stylex.props(styles.emptyBadge)}>{t("macro.emptyBadge")}</span>}
                <Trash2
                  size={13}
                  style={{ opacity: 0.6, cursor: "pointer", flexShrink: 0 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDelete(i);
                  }}
                />
              </div>
            ))}
          </div>
        </ScrollArea>
        <Button size="sm" onClick={() => fileRef.current?.click()} disabled={recording || !!busy}>
          {t("kb.import")}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".json"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importMacros(f);
            e.target.value = "";
          }}
        />
        <Button size="sm" onClick={exportMacros} disabled={recording || !!busy}>
          {t("kb.export")}
        </Button>
      </div>

      <div {...stylex.props(styles.main)}>
        {current ? (
          <>
            <div {...stylex.props(panelStyles.row)}>
              <span {...stylex.props(panelStyles.label)}>{t("macro.name")}</span>
              <input
                {...stylex.props(styles.textInput)}
                value={current.name}
                disabled={recording}
                onChange={(e) => updateCurrent({ ...current, name: e.target.value })}
              />
              <Button variant="primary" size="sm" onClick={() => void save()} disabled={!!busy || recording}>
                {t("macro.saveWrite")}
              </Button>
              <Button size="sm" onClick={() => void readFromDevice()} disabled={!!busy || recording}>
                {t("macro.readDevice")}
              </Button>
              <Button size="sm" onClick={openTextDialog} disabled={!!busy || recording}>
                {t("macro.textBtn")}
              </Button>
              <Button variant="danger" size="sm" onClick={() => setConfirmClear(true)} disabled={!!busy || recording || current.actions.length === 0}>
                {t("macro.clear")}
              </Button>
            </div>

            {/* 宏录制和延迟设置 */}
            <div {...stylex.props(styles.recBar)}>
              <span {...stylex.props(panelStyles.label)}>{t("macro.recordTitle")}</span>
              <div {...stylex.props(styles.recSeg)} role="radiogroup">
                {(
                  [
                    { mode: "record", label: t("macro.recDelayRecord") },
                    { mode: "default", label: t("macro.recDelayDefault") },
                    { mode: "fix", label: t("macro.recDelayFix") },
                  ] as const
                ).map((opt, i) => (
                  <Fragment key={opt.mode}>
                    {i > 0 && <div {...stylex.props(styles.recSegDivider)} />}
                    <button
                      type="button"
                      aria-pressed={recDelayMode === opt.mode}
                      onClick={() => {
                        setRecDelayMode(opt.mode);
                        if (opt.mode === "fix") setRecFixMs(30);
                      }}
                      {...stylex.props(styles.recSegItem(recDelayMode === opt.mode))}
                    >
                      {opt.label}
                    </button>
                  </Fragment>
                ))}
              </div>
              {recDelayMode === "fix" && (
                <NumberInput value={recFixMs} min={1} max={0xfffff} width={92} onChange={setRecFixMs} />
              )}
              <Button
                size="sm"
                variant={recording ? "danger" : "primary"}
                onClick={toggleRecord}
                disabled={!!busy || (!recording && !current)}
              >
                {recording ? t("macro.recordStop") : t("macro.recordStart")}
              </Button>
              {recording && <Hint>{t("macro.recordingHint")}</Hint>}
            </div>

            {/* 插入键盘、鼠标或延迟事件 */}
            <div {...stylex.props(styles.insertBar)}>
              <span {...stylex.props(panelStyles.label)}>{t("macro.insertEvent")}</span>
              <SelectBox
                compact
                value={evPos}
                onChange={(v) => setEvPos(v as "before" | "after")}
                options={[
                  { value: "before", label: t("macro.posBefore") },
                  { value: "after", label: t("macro.posAfter") },
                ]}
              />
              <SelectBox
                compact
                value={evKind}
                onChange={(v) => setEvKind(v as "keyboard" | "mouse" | "delay")}
                options={[
                  { value: "keyboard", label: t("macro.evKeyboard") },
                  { value: "mouse", label: t("macro.evMouse") },
                  { value: "delay", label: t("macro.evDelay") },
                ]}
              />
              {(evKind === "keyboard" || evKind === "mouse") && (
                <input
                  {...stylex.props(styles.textInput, styles.captureInput(capturingKind !== null))}
                  ref={captureInputRef}
                  readOnly
                  value={captureLabel()}
                  onFocus={() => setArmed(evKind)}
                  onBlur={() => setArmed(null)}
                  onKeyDown={(e) => {
                    if (capturingKind !== "keyboard") return;
                    e.preventDefault();
                    e.stopPropagation();
                    // Escape 也作为可捕获按键（usage 0x29）；取消捕获 = 点击别处失焦
                    const usage = eventCodeToUsage(e.code);
                    if (usage !== null) {
                      setCapKey(usage);
                      captureInputRef.current?.blur();
                    }
                  }}
                  onMouseDown={(e) => {
                    if (capturingKind !== "mouse") return;
                    e.preventDefault();
                    e.stopPropagation();
                    // 浏览器按左、中、右、后退、前进编号，对应 HID usage 1、4、2、8、16。
                    const usage =
                      e.button === 0 ? 1 : e.button === 1 ? 4 : e.button === 2 ? 2 : e.button === 3 ? 8 : e.button === 4 ? 16 : 0;
                    if (usage) {
                      setCapMouse(usage);
                      // 捕获成功即退出捕获态并显示结果；右键菜单屏蔽留 500ms 宽限，
                      // 覆盖随后才触发的 contextmenu
                      mouseMenuGraceUntilRef.current = Date.now() + 500;
                      captureInputRef.current?.blur();
                    }
                  }}
                />
              )}
              {/* 捕获输入右侧的键位下拉：与捕获结果双向同步，键盘受限时可直接选键 */}
              {evKind === "keyboard" && (
                <SelectBox
                  compact
                  value={String(capKey ?? "")}
                  placeholder={t("macro.pickKey")}
                  onChange={(v) => {
                    const n = Number(v);
                    if (n > 0) setCapKey(n);
                  }}
                  options={BASIC_KEYCODES.filter((k) => k.usage !== 0).map((k) => ({
                    value: String(k.usage),
                    label: k.label,
                  }))}
                />
              )}
              {evKind === "mouse" && (
                <SelectBox
                  compact
                  value={String(capMouse ?? "")}
                  placeholder={t("macro.pickKey")}
                  onChange={(v) => {
                    const n = Number(v);
                    if (n > 0) setCapMouse(n);
                  }}
                  options={MOUSE_KEYS.map((k) => ({ value: String(k.key), label: t(k.labelKey) }))}
                />
              )}
              {evKind === "delay" && (
                <NumberInput value={evDelayMs} min={0} max={999999} width={92} onChange={setEvDelayMs} />
              )}
              <Button
                variant="primary"
                size="sm"
                onClick={insertFromForm}
                disabled={
                  !!busy ||
                  recording ||
                  (evKind === "keyboard" && capKey === null) ||
                  (evKind === "mouse" && capMouse === null)
                }
              >
                 {t("macro.insert")}
               </Button>
             </div>

            {/* 动作列表：同宏列表，ScrollArea 接管滚动，gap 移到内层 div */}
            <ScrollArea>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {current.actions.map((a, ai) => (
                  <div
                    key={ai}
                    onClick={() => setSelAction(ai)}
                    {...stylex.props(styles.actionRow(selAction === ai))}
                  >
                    <span {...stylex.props(styles.rowIndex)}>{ai + 1}</span>
                    {/* 下拉外包 stopPropagation：点开下拉不误触发动作行选中 */}
                    <span onClick={(e) => e.stopPropagation()}>
                      <SelectBox
                        compact
                        value={String(a.action)}
                        onChange={(v) => patchAction(ai, { action: Number(v) })}
                        options={[
                          { value: "0", label: t("macro.press") },
                          { value: "1", label: t("macro.release") },
                          { value: "-1", label: t("macro.delayOnly") },
                        ]}
                      />
                    </span>
                    {a.action >= 0 && (
                      <span onClick={(e) => e.stopPropagation()}>
                        <SelectBox
                          compact
                          value={String(a.keyType === 1 ? 0 : a.keyType)}
                          onChange={(v) => {
                            const n = Number(v);
                            if (n === 0) {
                              // 修饰键使用类型 1，普通按键使用类型 0。
                              patchAction(ai, { keyType: a.key >= 0xe0 && a.key <= 0xe7 ? 1 : 0 });
                            } else {
                              patchAction(ai, { keyType: n, key: 0 });
                            }
                          }}
                          options={typeOptions(a.keyType).map((ty) => ({
                            value: String(ty.value),
                            label: t(ty.labelKey),
                          }))}
                        />
                      </span>
                    )}
                    {a.action >= 0 && (a.keyType === 0 || a.keyType === 1) && (
                      <span onClick={(e) => e.stopPropagation()}>
                        <SelectBox
                          compact
                          value={String(a.key)}
                          onChange={(v) => {
                            const key = Number(v);
                            patchAction(ai, { key, keyType: key >= 0xe0 && key <= 0xe7 ? 1 : 0 });
                          }}
                          options={BASIC_KEYCODES.filter((k) => k.usage !== 0).map((k) => ({
                            value: String(k.usage),
                            label: k.label,
                          }))}
                        />
                      </span>
                    )}
                    {a.action >= 0 && (a.keyType === 2 || a.keyType === 5) && (
                      <span onClick={(e) => e.stopPropagation()}>
                        <SelectBox
                          compact
                          value={String(a.key)}
                          onChange={(v) => patchAction(ai, { key: Number(v) })}
                          options={(a.keyType === 2 ? MOUSE_KEYS : WHEEL_KEYS).map((k) => ({
                            value: String(k.key),
                            label: t(k.labelKey),
                          }))}
                        />
                      </span>
                    )}
                    <span style={{ fontSize: 12, color: vars.colorFgDim, flexShrink: 0 }}>{t("macro.delay")}</span>
                    <NumberInput
                      value={a.delayMs}
                      min={0}
                      max={999999}
                      width={92}
                      onChange={(v) => patchAction(ai, { delayMs: v })}
                    />
                    <Button size="sm" onClick={() => moveAction(ai, -1)}>
                      ↑
                    </Button>
                    <Button size="sm" onClick={() => moveAction(ai, 1)}>
                      ↓
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => removeAction(ai)}>
                      <Trash2 size={12} />
                    </Button>
                  </div>
                ))}
                <div {...stylex.props(styles.actionRow(false))}>
                  <Button size="sm" onClick={appendAction}>
                    <Plus size={12} /> {t("macro.addAction")}
                  </Button>
                </div>
              </div>
            </ScrollArea>

            <div {...stylex.props(panelStyles.row)}>
              {busy && <Busy>{busy}</Busy>}
              {msg && <Hint>{msg}</Hint>}
            </div>
          </>
        ) : (
          <div {...stylex.props(styles.recBar)}>
            <Hint>{t("macro.empty")}</Hint>
            <Button size="sm" onClick={() => void readFromDevice()} disabled={!!busy}>
              {t("macro.readDevice")}
            </Button>
            <Button variant="primary" size="sm" onClick={() => void save()} disabled={!!busy}>
              {t("macro.saveWrite")}
            </Button>
            {busy && <Busy>{busy}</Busy>}
            {msg && <Hint>{msg}</Hint>}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingWrite !== null}
        onOpenChange={open => { if (!open) setPendingWrite(null); }}
        title={t("macro.saveWrite")}
        body={t("macro.bindingWarning")}
        confirmLabel={t("common.confirm")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => {
          if (pendingWrite) void save(pendingWrite, true);
          setPendingWrite(null);
        }}
      />

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title={t("macro.clearConfirmTitle")}
        body={t("macro.clearConfirmBody", { name: current?.name ?? "" })}
        confirmLabel={t("macro.clear")}
        cancelLabel={t("common.cancel")}
        danger
        onConfirm={clearCurrent}
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => setConfirmDelete(open ? confirmDelete : null)}
        title={t("macro.deleteConfirmTitle")}
        body={importPending ? t("macro.bindingWarning") : t("macro.deleteConfirmBody", {
          name: confirmDelete !== null ? macros[confirmDelete]?.name || defaultName(confirmDelete + 1) : "",
        }) + (storage === "slots" ? "" : " " + t("macro.bindingWarning"))}
        confirmLabel={t("kb.delete")}
        cancelLabel={t("common.cancel")}
        danger
        onConfirm={() => {
          if (confirmDelete !== null) removeMacro(confirmDelete);
          setConfirmDelete(null);
        }}
      />

      {/* 新建宏 */}
      <ConfirmDialog
        open={nameDialog}
        onOpenChange={setNameDialog}
        title={t("macro.newTitle")}
        body={importPending ? t("macro.bindingWarning") : t("macro.newBody") + (vacant < 0 ? "" : " " + t("macro.bindingWarning"))}
        confirmLabel={t(importPending ? "common.confirm" : "macro.saveWrite")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void confirmNewMacro()}
      >
        <input
          {...stylex.props(dialogStyles.input)}
          autoFocus
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void confirmNewMacro();
            }
          }}
        />
      </ConfirmDialog>

      {/* 编辑当前宏的动作 JSON */}
      <ConfirmDialog
        open={textDialog}
        onOpenChange={setTextDialog}
        wide
        title={t("macro.textTitle")}
        body=""
        confirmLabel={t("macro.textSave")}
        cancelLabel={t("common.cancel")}
        onConfirm={applyMacroText}
      >
        <textarea
          {...stylex.props(styles.textArea)}
          rows={8}
          spellCheck={false}
          value={textValue}
          onChange={(e) => {
            setTextValue(e.target.value);
            setTextErr("");
          }}
        />
        {textErr && <div {...stylex.props(styles.errText)}>{textErr}</div>}
        <ul {...stylex.props(styles.descList)}>
          {(
            ["textDesc1", "textDesc2", "textDesc3", "textDesc4", "textDesc5", "textDesc6"] as const
          ).map((k) => (
            <li key={k}>{t(`macro.${k}`)}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
