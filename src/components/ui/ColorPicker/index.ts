// ColorPicker 组合式取色器套件（仿 Vuelor @vuelor/picker 架构）。
// 用法：<ColorPickerRoot value=... onChange=...>（或弹出版 <ColorPickerPopover>）
//       内按需摆放 Canvas / Slider* / Input* / Tabs / EyeDropper / Presets 自由组装形式。
export { ColorPickerRoot, usePickerContext, type ColorPickerRootProps } from "./context";
export { ColorPickerCanvas } from "./Canvas";
export {
  ColorPickerSliderHue,
  ColorPickerSliderSaturation,
  ColorPickerSliderLightness,
  ColorPickerSliderRed,
  ColorPickerSliderGreen,
  ColorPickerSliderBlue,
  ColorPickerSliderAlpha,
} from "./Sliders";
export {
  ColorPickerInputHex,
  ColorPickerInputRGB,
  ColorPickerInputHSL,
  ColorPickerInputHSB,
  ColorPickerTabs,
  type ColorPickerMode,
} from "./Inputs";
export { ColorPickerPopover, type ColorPickerPopoverProps } from "./Popover";
export { ColorPickerEyeDropper, ColorPickerSwatch, ColorPickerPresets } from "./extras";
