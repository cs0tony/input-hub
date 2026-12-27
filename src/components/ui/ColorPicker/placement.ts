// ColorPickerPopover 弹层的定位计算。坐标全部是视口坐标：弹层经 Portal 挂在 body 上并
// position:fixed，参照系就是视口，与触发器 getBoundingClientRect() 同系，不需要再换算。
// 定位本身是纯计算（不碰 DOM），各边界场景可以直接代入数字推演。

/** 弹层与触发器的间距（沿用原先 top: calc(100% + 6px) 的 6px） */
const OFFSET = 6;
/** 弹层四边与窗口的最小留白 */
const MARGIN = 8;

export interface Placement {
  left: number;
  top: number;
  /** 落在触发器哪一侧（仅供核对/调试，渲染只读 left/top） */
  side: "bottom" | "top";
}

function clamp(value: number, min: number, max: number): number {
  // max < min 意味着弹层比「窗口 − 两侧留白」还大：贴住 min 边、只向另一侧溢出，不来回跳
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * 算出弹层左上角的视口坐标。取位优先级：
 * 1. 默认在触发器下方、与触发器左对齐；
 * 2. 下方放不下、且上方空间更大 → 翻到上方（两侧都放不下时即「取空间大的一侧」）；
 * 3. 水平越界 → 平移回界内；垂直越界 → 钳在窗口内。
 * 上下界都是整数，钳制之后再取整不会越过留白；整数坐标也让卡片文字/描边不落在半个物理像素上。
 */
export function placePopup(
  trigger: { left: number; top: number; width: number; height: number },
  popup: { width: number; height: number },
  viewport: { width: number; height: number },
): Placement {
  const triggerBottom = trigger.top + trigger.height;
  // 两侧可用高度：都扣掉与触发器的间距和窗口留白，才能直接和弹层高度比
  const spaceBelow = viewport.height - MARGIN - triggerBottom - OFFSET;
  const spaceAbove = trigger.top - OFFSET - MARGIN;
  const flip = spaceBelow < popup.height && spaceAbove > spaceBelow;

  return {
    side: flip ? "top" : "bottom",
    left: Math.round(clamp(trigger.left, MARGIN, viewport.width - MARGIN - popup.width)),
    top: Math.round(
      clamp(
        flip ? trigger.top - OFFSET - popup.height : triggerBottom + OFFSET,
        MARGIN,
        viewport.height - MARGIN - popup.height,
      ),
    ),
  };
}

/**
 * 触发器此刻是否还露出至少一部分：先与视口求交，再逐级与会裁切的祖先求交。
 * 后者不能省——内部滚动区（ScrollArea 的 root 是 overflow:hidden）把触发器滚出自己的
 * 盒子后，触发器仍落在窗口范围内，但已经被裁掉看不见了。
 */
export function isAnchorVisible(anchor: HTMLElement): boolean {
  const rect = anchor.getBoundingClientRect();
  let left = Math.max(rect.left, 0);
  let top = Math.max(rect.top, 0);
  let right = Math.min(rect.right, window.innerWidth);
  let bottom = Math.min(rect.bottom, window.innerHeight);
  for (let node = anchor.parentElement; node; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    // 只有一轴 visible、另一轴不是时，visible 会被浏览器计算成 auto，所以只放过两轴都 visible 的
    if (overflowX === "visible" && overflowY === "visible") continue;
    // 裁剪框是 padding box：getBoundingClientRect 含边框，clientLeft/clientTop 即边框宽
    const box = node.getBoundingClientRect();
    const boxLeft = box.left + node.clientLeft;
    const boxTop = box.top + node.clientTop;
    left = Math.max(left, boxLeft);
    top = Math.max(top, boxTop);
    right = Math.min(right, boxLeft + node.clientWidth);
    bottom = Math.min(bottom, boxTop + node.clientHeight);
  }
  return right > left && bottom > top;
}
