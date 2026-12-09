import type { ComponentType } from "react";
import type { Tool } from "../../lib/settings";
import {
  AssetIcon,
  CustomIcon,
  FontIcon,
  FullPageIcon,
  MeasureIcon,
  ResponsiveIcon,
  ShotIcon,
} from "./icons";

export type BarId =
  | "custom"
  | "full"
  | "responsive"
  | "font"
  | "assets"
  | "measure"
  | "screenshot";

export type BarTool = {
  id: BarId;
  /** Short name shown in the tooltip. */
  label: string;
  /** Accessible name; stays descriptive for assistive technology. */
  name: string;
  key: string;
  Icon: ComponentType<{ size?: number }>;
  /** The setting that can hide this tool, when it can be hidden. */
  hides?: Tool;
};

export const barItems: BarTool[] = [
  {
    id: "custom",
    label: "Custom",
    name: "Capture element to Figma",
    key: "C",
    Icon: CustomIcon,
  },
  {
    id: "full",
    label: "Full page",
    name: "Capture full page to Figma",
    key: "F",
    Icon: FullPageIcon,
  },
  {
    id: "responsive",
    label: "Responsive",
    name: "Responsive",
    key: "R",
    Icon: ResponsiveIcon,
    hides: "Responsive",
  },
  {
    id: "font",
    label: "Font inspect",
    name: "Font inspect",
    key: "T",
    Icon: FontIcon,
    hides: "Font",
  },
  {
    id: "assets",
    label: "Asset grabber",
    name: "Asset grabber",
    key: "A",
    Icon: AssetIcon,
    hides: "Assets",
  },
  {
    id: "measure",
    label: "Measure",
    name: "Measure",
    key: "M",
    Icon: MeasureIcon,
    hides: "Measure",
  },
  {
    id: "screenshot",
    label: "Screenshot",
    name: "Screenshot",
    key: "S",
    Icon: ShotIcon,
    hides: "Screenshot",
  },
];
