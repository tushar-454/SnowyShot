import { create } from "zustand";
import type { ImportSummary } from "../shared/messages";
import { defaultPreferences, type Preferences } from "../shared/preferences";
import type { Diagnostics } from "./diagnostics";
import type { Step } from "./progress";

export type Phase =
  | "idle"
  | "validating"
  | "preparing"
  | "rendering"
  | "converting"
  | "transferring"
  | "inserting"
  | "completed"
  | "cancelled"
  | "failed";

export const activePhases: readonly Phase[] = [
  "validating",
  "preparing",
  "rendering",
  "converting",
  "transferring",
  "inserting",
];

export type Tab = "upload" | "code";

interface Pending {
  kind: "html" | "zip" | "snowyshot";
  name: string;
  /** ZIP only. */
  pages?: { path: string; selected: boolean }[];
  /** Review screen preview, when auto import is off. */
  previewDoc?: string;
  previewWidth?: number;
  previewHeight?: number;
  warnings?: string[];
}

interface FailureInfo {
  message: string;
  hint?: string;
  detail?: string;
  rolledBack?: boolean;
  /** The step the import was in when it failed. */
  step?: Step;
}

interface Completed {
  summary: ImportSummary;
  source: string;
  durationMs: number;
  pipelineWarnings: string[];
  viewports: number;
  /** Why the result is probably missing content, when it is. */
  incomplete: string[];
}

interface FontFamilyInfo {
  family: string;
  styles: string[];
}

interface State {
  ready: boolean;
  /** UI and main thread come from different builds. */
  stale: boolean;
  theme: "light" | "dark";
  prefs: Preferences;
  tab: Tab;
  code: string;
  phase: Phase;
  source: string;
  /** The current step of the active import, or undefined when idle. */
  step: Step | undefined;
  /** Measured counts for the current step. */
  progress: { done: number; total: number } | undefined;
  /** Highest overall percent shown for this import; it never goes down. */
  overall: number | undefined;
  /** performance.now() when the active import began and when main last spoke. */
  startedAt: number;
  lastMainAt: number;
  diagnostics: Diagnostics | undefined;
  pending: Pending | undefined;
  completed: Completed | undefined;
  failure: FailureInfo | undefined;
  inputError: FailureInfo | undefined;
  fonts: FontFamilyInfo[];
  advancedOpen: boolean;
  reportOpen: boolean;
  set(patch: Partial<Omit<State, "set" | "patchPrefs">>): void;
  patchPrefs(patch: Partial<Preferences>): void;
}

export const useStore = create<State>((set) => ({
  ready: false,
  stale: false,
  theme: "light",
  prefs: defaultPreferences,
  tab: "upload",
  code: "",
  phase: "idle",
  source: "",
  step: undefined,
  progress: undefined,
  overall: undefined,
  startedAt: 0,
  lastMainAt: 0,
  diagnostics: undefined,
  pending: undefined,
  completed: undefined,
  failure: undefined,
  inputError: undefined,
  fonts: [],
  advancedOpen: false,
  reportOpen: false,
  set: (patch) => set(patch),
  patchPrefs: (patch) =>
    set((state) => ({ prefs: { ...state.prefs, ...patch } })),
}));
