import { create } from "zustand";
import type { ImportSummary } from "../shared/messages";
import { defaultPreferences, type Preferences } from "../shared/preferences";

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
}

interface Completed {
  summary: ImportSummary;
  source: string;
  durationMs: number;
  pipelineWarnings: string[];
  viewports: number;
}

interface FontFamilyInfo {
  family: string;
  styles: string[];
}

interface State {
  ready: boolean;
  theme: "light" | "dark";
  prefs: Preferences;
  tab: Tab;
  code: string;
  phase: Phase;
  source: string;
  stage: string;
  progress: { done: number; total: number } | undefined;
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
  theme: "light",
  prefs: defaultPreferences,
  tab: "upload",
  code: "",
  phase: "idle",
  source: "",
  stage: "",
  progress: undefined,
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
