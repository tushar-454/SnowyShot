import { useState, type ReactNode, type RefObject } from "react";
import { AssetsPanel } from "../AssetsPanel";
import { ColorPanel } from "../ColorPanel";
import { Inspector, TokenActions } from "../Inspector";
import type { Settings } from "../../lib/settings";
import { Popover } from "./Popover";

export type ExtraId =
  "inspect" | "typography" | "color" | "contrast" | "media" | "tokens";

const extraTitles: Record<ExtraId, string> = {
  inspect: "Inspect",
  typography: "Typography",
  color: "Color",
  contrast: "Contrast",
  media: "Media",
  tokens: "Tokens",
};

export function ExtraPanel({
  id,
  dock,
  selected,
  hover,
  sample,
  format,
  contextual,
  pick,
  pickPixel,
  report,
  onClose,
}: {
  id: ExtraId;
  dock: RefObject<HTMLDivElement | null>;
  selected: Element[];
  hover?: Element;
  sample?: string;
  format: Settings["colorFormat"];
  contextual?: (element: Element) => ReactNode;
  pick: () => void;
  pickPixel: () => void;
  report: (message: string) => void;
  onClose: () => void;
}) {
  const [fonts, showFonts] = useState(false);
  const name = extraTitles[id];
  const titles: Record<ExtraId, string> = {
    inspect: "Inspect CSS",
    typography: "Typography",
    color: "Color picker",
    contrast: "Contrast",
    media: "Media",
    tokens: "Design tokens",
  };
  return (
    <Popover
      dock={dock}
      anchor="dock"
      width={id === "media" || id === "tokens" ? 340 : 350}
      label={`${name} panel`}
      title={titles[id]}
      onClose={onClose}
      className="sb-extra"
    >
      <div className="ss-content">
        {(id === "inspect" || id === "typography") && (
          <Inspector
            key={id}
            selected={selected}
            hover={hover}
            tool={id === "inspect" ? "Inspect" : "Typography"}
            contextual={id === "inspect" ? contextual : undefined}
            pick={pick}
            report={report}
          />
        )}
        {(id === "color" || id === "contrast") && (
          <ColorPanel
            key={id}
            selected={selected.at(-1)}
            checkContrast={id === "contrast"}
            sample={sample}
            format={format}
            pick={pick}
            pickPixel={pickPixel}
            report={report}
          />
        )}
        {id === "typography" && (
          <details onToggle={(event) => showFonts(event.currentTarget.open)}>
            <summary>Font sources</summary>
            {fonts && (
              <AssetsPanel media={false} initialFilter="Font" report={report} />
            )}
          </details>
        )}
        {id === "media" && <AssetsPanel media report={report} />}
        {id === "tokens" && <TokenActions report={report} />}
      </div>
    </Popover>
  );
}
