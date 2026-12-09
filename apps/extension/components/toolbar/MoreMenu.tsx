import type { ComponentType, RefObject } from "react";
import {
  Braces,
  Contrast,
  Film,
  FolderOpen,
  Info,
  Palette,
  Pipette,
  Power,
  Settings2,
  Type,
} from "lucide-react";
import { toolLabels, type Tool } from "../../lib/settings";
import { Popover } from "./Popover";
import {
  AssetIcon,
  FontIcon,
  MeasureIcon,
  ResponsiveIcon,
  ShotIcon,
} from "./icons";
import type { ExtraId } from "./ExtraPanel";

const toggles: {
  tool: Tool;
  Icon: ComponentType<{ size?: number }>;
}[] = [
  { tool: "Responsive", Icon: ResponsiveIcon },
  { tool: "Assets", Icon: AssetIcon },
  { tool: "Font", Icon: FontIcon },
  { tool: "Measure", Icon: MeasureIcon },
  { tool: "Screenshot", Icon: ShotIcon },
];

const extras: {
  id: ExtraId | "shots" | "details" | "settings" | "close";
  tool?: Tool;
  label: string;
  Icon: ComponentType<{ size?: number }>;
}[] = [
  { id: "inspect", tool: "Inspect", label: "Inspect CSS", Icon: Braces },
  { id: "typography", tool: "Typography", label: "Typography", Icon: Type },
  { id: "color", tool: "Color", label: "Color picker", Icon: Pipette },
  { id: "contrast", tool: "Contrast", label: "Contrast", Icon: Contrast },
  { id: "media", tool: "Media", label: "Media", Icon: Film },
  { id: "tokens", label: "Design tokens", Icon: Palette },
  { id: "shots", label: "Screenshot options", Icon: ShotIcon },
];

export type MoreChoice = (typeof extras)[number]["id"] | "local-folder";

export function MoreMenu({
  dock,
  hidden,
  hasCapture,
  canChooseFolder,
  onToggle,
  onChoose,
}: {
  dock: RefObject<HTMLDivElement | null>;
  hidden: Tool[];
  hasCapture: boolean;
  canChooseFolder: boolean;
  onToggle: (tool: Tool, shown: boolean) => void;
  onChoose: (choice: MoreChoice) => void;
}) {
  const row = (
    id: MoreChoice,
    label: string,
    Icon: ComponentType<{ size?: number }>,
  ) => (
    <button
      key={id}
      className="sb-item"
      role="menuitem"
      onClick={(event) => {
        if (event.nativeEvent.isTrusted) onChoose(id);
      }}
    >
      <Icon size={16} />
      <span>{label}</span>
    </button>
  );
  return (
    <Popover
      dock={dock}
      anchor="dock"
      width={214}
      role="menu"
      label="More tools menu"
      className="sb-menu"
    >
      {toggles.map(({ tool, Icon }) => {
        const shown = !hidden.includes(tool);
        const label = toolLabels[tool];
        return (
          <div className="sb-item" key={tool}>
            <Icon size={16} />
            <span>{label}</span>
            <button
              className="sb-switch"
              role="switch"
              aria-checked={shown}
              aria-label={label}
              onClick={(event) => {
                if (event.nativeEvent.isTrusted) onToggle(tool, !shown);
              }}
            />
          </div>
        );
      })}
      <hr />
      {extras
        .filter(({ tool }) => !tool || !hidden.includes(tool))
        .map(({ id, label, Icon }) => row(id, label, Icon))}
      {hasCapture && row("details", "Last capture details", Info)}
      {canChooseFolder && row("local-folder", "Choose page folder", FolderOpen)}
      <hr />
      {row("settings", toolLabels.Settings, Settings2)}
      {row("close", "Close extension", Power)}
    </Popover>
  );
}
