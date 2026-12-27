import * as ScrollAreaPrimitive from "@radix-ui/react-scroll-area";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { vars } from "../../theme/tokens.stylex";

const styles = stylex.create({
  // Root 必须有确定高度才会滚动：作为 flex column 容器（如 App.tsx 的 <main>）
  // 的子元素时，用 flexGrow:1 + minHeight:0 占满剩余空间；overflow:hidden
  // 防止内容溢出 Root 边界（滚动完全交给 Viewport）
  root: {
    position: "relative",
    flexGrow: 1,
    minHeight: 0,
    width: "100%",
    overflow: "hidden",
  },
  // Radix 在 Viewport 内部会再包一层 display:table; min-width:100% 的容器
  // （用于测量内容尺寸），children 直接放进去即可，宽高交给 Viewport 自身。
  // Viewport 的原生滚动条由 Radix 注入的全局 CSS 隐藏，无需自己处理。
  viewport: {
    width: "100%",
    height: "100%",
  },
  // 悬浮式轨道：透明背景、无 padding，配合 Radix 内联的绝对定位不占布局空间；
  // type="hover" 下指针进入区域才挂载、移出后延迟卸载，无需自己写显隐动画
  // （StyleX 无法表达 data-state，可见性完全由 Radix 机制控制）
  scrollbar: {
    display: "flex",
    backgroundColor: "transparent",
    padding: 0,
    userSelect: "none",
    touchAction: "none",
  },
  scrollbarVertical: {
    flexDirection: "column",
    width: 8,
  },
  scrollbarHorizontal: {
    flexDirection: "row",
    height: 8,
  },
  // thumb 的长度/厚度由 Radix 通过内联 CSS 变量（--radix-scroll-area-thumb-width/height）
  // 控制，这里只负责外观：宽度随轨道拉伸（flex 交叉轴默认 stretch）
  thumb: {
    borderRadius: 4,
    backgroundColor: vars.colorBorderStrong,
    transition: "background-color .15s ease",
    ":hover": { backgroundColor: vars.colorFgFaint },
    // 官方示例的命中区扩展：::before 覆盖整个 thumb 并随 transform 放大，
    // 快速拖动时指针不易脱离 thumb 导致拖拽中断
    "::before": {
      content: "''",
      position: "absolute",
      top: "50%",
      left: "50%",
      transform: "translate(-50%, -50%)",
      width: "100%",
      height: "100%",
    },
  },
});

interface Props {
  children: ReactNode;
  /** 合并到 Root 上的额外样式（如覆盖 flexGrow / padding 等） */
  style?: stylex.StyleXStyles;
}

// 可复用滚动容器：悬浮式细滚动条（宽/高 8px），thumb 悬停变亮、轨道透明不占布局空间
export default function ScrollArea({ children, style }: Props) {
  return (
    <ScrollAreaPrimitive.Root
      type="hover"
      scrollHideDelay={600}
      {...stylex.props(styles.root, style)}
    >
      <ScrollAreaPrimitive.Viewport {...stylex.props(styles.viewport)}>
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollAreaPrimitive.Scrollbar
        orientation="vertical"
        {...stylex.props(styles.scrollbar, styles.scrollbarVertical)}
      >
        <ScrollAreaPrimitive.Thumb {...stylex.props(styles.thumb)} />
      </ScrollAreaPrimitive.Scrollbar>
      <ScrollAreaPrimitive.Scrollbar
        orientation="horizontal"
        {...stylex.props(styles.scrollbar, styles.scrollbarHorizontal)}
      >
        <ScrollAreaPrimitive.Thumb {...stylex.props(styles.thumb)} />
      </ScrollAreaPrimitive.Scrollbar>
    </ScrollAreaPrimitive.Root>
  );
}
