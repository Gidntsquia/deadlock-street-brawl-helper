interface Panel {
  readonly id: unknown;
  readonly paneltype: unknown;
  text: unknown;
  readonly visible: unknown;
  readonly heroid?: unknown;
  readonly actualxoffset: unknown;
  readonly actualyoffset: unknown;
  readonly actuallayoutwidth: unknown;
  readonly actuallayoutheight: unknown;
  readonly actualuiscale_x: unknown;
  readonly style: Record<string, string | null>;
  FindChildTraverse(id: string): Panel | null;
  BHasClass(cls: string): unknown;
  BHasHoverStyle(): unknown;
  AddClass(cls: string): void;
  RemoveClass(cls: string): void;
  GetParent(): Panel | null;
  GetChildCount(): unknown;
  GetChild(i: number): Panel | null;
  GetAttributeString(name: string, fallback: string): unknown;
  SetAttributeString(name: string, value: string): void;
  IsValid(): unknown;
  SetPanelEvent(event: string, fn: () => void): void;
}

declare const $: {
  GetContextPanel(): Panel;
  Msg(line: string): void;
  Schedule(seconds: number, fn: () => void): number;
  CancelScheduled(handle: number): void;
  RegisterForUnhandledEvent(name: string, fn: (...args: unknown[]) => void): unknown;
  Localize(token: string, panel: Panel): unknown;
  DispatchEvent(event: string, panel: Panel, name: string): void;
  MousePosition(): unknown;
};
declare const SBH_VERSION: string;
declare const SBH_STAMP: string;
