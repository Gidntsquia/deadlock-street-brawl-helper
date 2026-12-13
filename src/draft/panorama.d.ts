// The parts of the game's Panorama script API this mod uses. Reads are typed `unknown` where the game may hand back
// anything (a removed panel, a value it never set): callers check them.

interface Panel {
  readonly id: unknown;
  readonly paneltype: unknown;
  text: unknown;
  readonly visible: unknown;
  readonly hittest?: unknown;
  readonly enabled?: unknown;
  readonly heroid?: unknown;
  readonly actualxoffset: unknown;
  readonly actualyoffset: unknown;
  readonly actuallayoutwidth: unknown;
  readonly actuallayoutheight: unknown;
  readonly actualuiscale_x: unknown;
  readonly style: Record<string, string | null>;
  // an Image panel's source, read by `imageSrcOf`
  readonly src?: unknown;
  readonly defaultsrc?: unknown;
  readonly image?: unknown;
  GetImage?(): unknown;
  GetImageSrc?(): unknown;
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
  GetAttributeInt(name: string, fallback: number): unknown;
  IsValid(): unknown;
  SetPanelEvent(event: string, fn: () => void): void;
}

declare const $: {
  GetContextPanel(): Panel;
  Msg(line: string): void;
  Schedule(seconds: number, fn: () => void): void;
  Localize(token: string, panel: Panel): unknown;
  DispatchEvent(event: string, panel: Panel, name: string): void;
  MousePosition?(): unknown;
};
/** Missing from some clients: a read throws, which `tryGet` turns into null. */
declare const GameUI: { GetCursorPosition(): unknown };
declare const SBH_VERSION: string;
declare const SBH_STAMP: string;
