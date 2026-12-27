import { forwardRef } from "react";
import type { IconProps } from "@phosphor-icons/react";

type BacklightVariant = "increase" | "decrease";

/** The three rays and three keycap bars used by the official Mac backlight glyphs. */
const KeyboardBacklightGlyph = forwardRef<SVGSVGElement, IconProps & { variant: BacklightVariant }>(
  function KeyboardBacklightGlyph(
    { variant, size = "1em", color = "currentColor", weight: _weight, mirrored, alt, style, ...svgProps },
    ref,
  ) {
    const increase = variant === "increase";
    const label = alt ?? svgProps["aria-label"];

    return (
      <svg
        {...svgProps}
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={increase ? "0 0 58 36" : "0 0 46 28"}
        width={size}
        height={size}
        fill={color}
        role={label ? "img" : undefined}
        aria-label={label}
        aria-hidden={label ? undefined : true}
        style={{ ...style, transform: mirrored ? `scaleX(-1) ${style?.transform ?? ""}` : style?.transform }}
      >
        {increase ? (
          <>
            <rect x="27" y="2" width="4" height="10" rx="2" />
            <path d="M11.5 13.2 L16.8 18.1 M46.5 13.2 L41.2 18.1" fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" />
            <rect x="2" y="27" width="12" height="5" rx="1.6" />
            <rect x="18" y="27" width="22" height="5" rx="1.6" />
            <rect x="44" y="27" width="12" height="5" rx="1.6" />
          </>
        ) : (
          <>
            <rect x="21" y="2" width="4" height="8" rx="2" />
            <path d="M9.5 10.7 L14.3 15.4 M36.5 10.7 L31.7 15.4" fill="none" stroke={color} strokeWidth="4.5" strokeLinecap="round" />
            <rect x="2" y="22" width="10" height="4" rx="1.5" />
            <rect x="15" y="22" width="16" height="4" rx="1.5" />
            <rect x="34" y="22" width="10" height="4" rx="1.5" />
          </>
        )}
      </svg>
    );
  },
);

export const KeyboardBacklightIncreaseIcon = forwardRef<SVGSVGElement, IconProps>(
  (props, ref) => <KeyboardBacklightGlyph {...props} ref={ref} variant="increase" />,
);
KeyboardBacklightIncreaseIcon.displayName = "KeyboardBacklightIncreaseIcon";

export const KeyboardBacklightDecreaseIcon = forwardRef<SVGSVGElement, IconProps>(
  (props, ref) => <KeyboardBacklightGlyph {...props} ref={ref} variant="decrease" />,
);
KeyboardBacklightDecreaseIcon.displayName = "KeyboardBacklightDecreaseIcon";
