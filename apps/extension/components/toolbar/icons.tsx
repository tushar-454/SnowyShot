import type { ReactNode } from "react";
import {
  Camera,
  Image as ImageIcon,
  MonitorSmartphone,
  MousePointerClick,
} from "lucide-react";

type IconProps = { size?: number };

function Outline({ size = 20, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** SnowyShot mark: a snowflake with arrow tips. */
export function Logo({ size = 24 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      stroke="currentColor"
      strokeWidth={7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M64 23v82M28.5 43.5l71 41M28.5 84.5l71-41" />
      <path d="m51 29 13 13 13-13m-26 70 13-13 13 13M29 57l17-4-4-17m44 56-4-17 17-4m-70 0 17 4-4 17m44-56-4 17 17 4" />
    </svg>
  );
}

export const CustomIcon = ({ size = 20 }: IconProps) => (
  <MousePointerClick size={size} strokeWidth={1.5} aria-hidden="true" />
);
export const FullPageIcon = ({ size = 20 }: IconProps) => (
  <Outline size={size}>
    <path d="M4 8V6a2 2 0 0 1 2-2h2m8 0h2a2 2 0 0 1 2 2v2m0 8v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
    <rect x="8.5" y="8.5" width="7" height="7" rx="1.5" />
  </Outline>
);
export const ResponsiveIcon = ({ size = 20 }: IconProps) => (
  <MonitorSmartphone size={size} strokeWidth={1.5} aria-hidden="true" />
);
export const FontIcon = ({ size = 20 }: IconProps) => (
  <Outline size={size}>
    <path d="M14.5 4.5c-1.9-1-3.6-.2-4.1 2L8 18M6.5 10h7" />
    <circle cx="16" cy="15.5" r="3" />
    <path d="m18.2 17.8 2.3 2.2" />
  </Outline>
);
export const AssetIcon = ({ size = 20 }: IconProps) => (
  <ImageIcon size={size} strokeWidth={1.5} aria-hidden="true" />
);
export const MeasureIcon = ({ size = 20 }: IconProps) => (
  <Outline size={size}>
    <rect x="3.5" y="3" width="8" height="18" rx="1.8" />
    <path d="M3.5 7.5h3M3.5 12h4M3.5 16.5h3M17.5 4v16m-2.5-13.5 2.5-2.5 2.5 2.5m-5 11 2.5 2.5 2.5-2.5" />
  </Outline>
);
export const ShotIcon = ({ size = 20 }: IconProps) => (
  <Camera size={size} strokeWidth={1.5} aria-hidden="true" />
);
export const MoreIcon = ({ size = 20 }: IconProps) => (
  <Outline size={size}>
    <circle cx="7" cy="7" r="3" />
    <circle cx="17" cy="7" r="3" />
    <circle cx="7" cy="17" r="3" />
    <path d="m14.5 14.5 5 5m0-5-5 5" />
  </Outline>
);
export const SparkCursor = ({ size = 14 }: IconProps) => (
  <MousePointerClick size={size} strokeWidth={1.75} aria-hidden="true" />
);
