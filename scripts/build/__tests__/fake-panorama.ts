import vm from 'node:vm';

export class FakePanel {
  text = '';
  visible = true;
  heroid: number | undefined;
  paneltype = 'Panel';
  actualxoffset = 0;
  actualyoffset = 0;
  actuallayoutwidth = 100;
  actuallayoutheight = 100;
  actualuiscale_x = 1;
  style: Record<string, string | null> = {};
  parent: FakePanel | null = null;
  children: FakePanel[] = [];
  classes = new Set<string>();
  attributes = new Map<string, string>();
  calls: Record<string, number>;
  id: string;
  constructor(id: string, calls: Record<string, number>) {
    this.id = id;
    this.calls = calls;
  }
  add(id: string, set: Partial<Pick<FakePanel, 'text' | 'heroid' | 'paneltype' | 'visible'>> & { classes?: string[] } = {}): FakePanel {
    const child = new FakePanel(id, this.calls);
    const { classes, ...fields } = set;
    Object.assign(child, fields);
    for (const name of classes ?? []) child.classes.add(name);
    child.parent = this;
    this.children.push(child);
    return child;
  }
  private count(name: string): void {
    this.calls[name] = (this.calls[name] ?? 0) + 1;
  }
  private under(id: string): FakePanel | null {
    for (const child of this.children) {
      const found = child.id === id ? child : child.under(id);
      if (found) return found;
    }
    return null;
  }
  FindChildTraverse(id: string): FakePanel | null {
    this.count('FindChildTraverse');
    this.count(`find ${id}`);
    return this.under(id);
  }
  GetParent(): FakePanel | null {
    this.count('GetParent');
    return this.parent;
  }
  BHasClass(name: string): boolean {
    return this.classes.has(name);
  }
  BHasHoverStyle(): boolean {
    return false;
  }
  AddClass(name: string): void {
    this.classes.add(name);
  }
  RemoveClass(name: string): void {
    this.classes.delete(name);
  }
  GetChildCount(): number {
    return this.children.length;
  }
  GetChild(index: number): FakePanel | null {
    return this.children[index] ?? null;
  }
  GetAttributeString(name: string, fallback: string): string {
    return this.attributes.get(name) ?? fallback;
  }
  SetAttributeString(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  IsValid(): boolean {
    return true;
  }
  SetPanelEvent(): void {}
}

interface Game {
  lines: string[];
  said: (kind: string) => Record<string, unknown>[];
  scheduled: () => number;
  schedules: number[];
  run: (ms: number) => void;
  fire: (name: string, argument?: number) => void;
  load: (script: string) => void;
}

export function fakeGame(ctx: FakePanel, options: { refuse?: string; msPerRead?: number } = {}): Game {
  const clock = { now: 1_000_000 };
  const queue: { at: number; fn: () => void }[] = [];
  const handlers = new Map<string, (argument?: number) => void>();
  const lines: string[] = [];
  const schedules: number[] = [];
  const $ = {
    GetContextPanel: () => ctx,
    Msg: (line: string) => void lines.push(line),
    Schedule: (seconds: number, fn: () => void) => {
      schedules.push(seconds);
      queue.push({ at: clock.now + seconds * 1000, fn });
      return queue.length;
    },
    CancelScheduled: () => undefined,
    Localize: () => '',
    DispatchEvent: () => undefined,
    MousePosition: () => [0, 0],
    RegisterForUnhandledEvent: (name: string, fn: (argument?: number) => void) => {
      if (name === options.refuse) throw new Error('no such event');
      handlers.set(name, fn);
    },
  };
  const now = (): number => (clock.now += options.msPerRead ?? 0);
  const sandbox = vm.createContext({ $, fakeNow: now });
  vm.runInContext('Date.now = fakeNow;', sandbox);
  const said = (kind: string): Record<string, unknown>[] => {
    const whole = new Map<string, string>();
    const out: Record<string, unknown>[] = [];
    for (const line of lines) {
      const m = /^SBH (\w+) (\d+)\/(\d+): (.*)$/.exec(line);
      if (!m || m[1] !== kind) continue;
      const text = (whole.get(kind) ?? '') + m[4];
      whole.set(kind, m[2] === m[3] ? '' : text);
      if (m[2] === m[3] && text.startsWith('{')) out.push(JSON.parse(text));
    }
    return out;
  };
  const run = (ms: number): void => {
    const end = clock.now + ms;
    for (;;) {
      queue.sort((a, b) => a.at - b.at);
      if (!queue.length || queue[0].at > end) break;
      const next = queue.shift() as { at: number; fn: () => void };
      clock.now = Math.max(clock.now, next.at);
      next.fn();
    }
    clock.now = Math.max(clock.now, end);
  };
  return {
    lines,
    said,
    schedules,
    scheduled: () => queue.length,
    run,
    fire: (name, argument) => handlers.get(name)?.(argument),
    load: (script) => void vm.runInContext(script, sandbox),
  };
}
