/** Mobile-only sheet + 5-tab shell. Desktop layout is left untouched. */

export type MobileTab = "layers" | "seismic" | "gravity" | "radar" | "tour" | "time";

export interface ParkedNode {
  el: HTMLElement;
  parent: Node;
  next: Node | null;
}

const TAB_TITLES: Record<MobileTab, string> = {
  layers: "Layers",
  seismic: "Seismic",
  gravity: "Gravity",
  radar: "Radar",
  tour: "Tour",
  time: "Time",
};

export class MobileShell {
  readonly sheet: HTMLElement;
  readonly body: HTMLElement;
  readonly title: HTMLElement;
  private parked: ParkedNode[] = [];
  private tab: MobileTab | null = null;
  private expanded = false;
  private dragStartY = 0;
  private dragging = false;

  constructor(
    sheet: HTMLElement,
    private readonly onChange: (tab: MobileTab | null) => void,
  ) {
    this.sheet = sheet;
    this.body = sheet.querySelector("#mobile-sheet-body") as HTMLElement;
    this.title = sheet.querySelector("#mobile-sheet-title") as HTMLElement;
    const handle = sheet.querySelector("#mobile-sheet-handle") as HTMLElement;
    handle.addEventListener("click", () => this.toggleExpanded());
    handle.addEventListener("pointerdown", (ev) => this.onHandleDown(ev));
    handle.addEventListener("pointermove", (ev) => this.onHandleMove(ev));
    handle.addEventListener("pointerup", (ev) => this.onHandleUp(ev));
    handle.addEventListener("pointercancel", () => {
      this.dragging = false;
    });
    sheet.querySelector("#btn-mobile-sheet-close")?.addEventListener("click", () => this.close());
    sheet.querySelector("#btn-mobile-sheet-expand")?.addEventListener("click", () => this.toggleExpanded());
  }

  activeTab(): MobileTab | null {
    return this.tab;
  }

  isOpen(): boolean {
    return this.tab != null;
  }

  open(tab: MobileTab, nodes: HTMLElement[]): void {
    this.restore();
    this.tab = tab;
    this.expanded = false;
    this.title.textContent = TAB_TITLES[tab];
    this.sheet.hidden = false;
    this.sheet.classList.remove("expanded");
    document.body.classList.add("mobile-sheet-open");
    document.body.dataset.mobileTab = tab;
    for (const node of nodes) this.park(node);
    this.body.scrollTop = 0;
    this.syncTabButtons();
    this.onChange(tab);
  }

  close(): void {
    if (!this.tab && this.sheet.hidden) return;
    this.restore();
    this.tab = null;
    this.expanded = false;
    this.sheet.hidden = true;
    this.sheet.classList.remove("expanded");
    document.body.classList.remove("mobile-sheet-open");
    delete document.body.dataset.mobileTab;
    this.syncTabButtons();
    this.onChange(null);
  }

  toggle(tab: MobileTab, nodes: HTMLElement[]): void {
    if (this.tab === tab) this.close();
    else this.open(tab, nodes);
  }

  toggleExpanded(): void {
    if (!this.tab) return;
    this.expanded = !this.expanded;
    this.sheet.classList.toggle("expanded", this.expanded);
    document.body.classList.toggle("mobile-sheet-expanded", this.expanded);
  }

  restore(): void {
    for (let i = this.parked.length - 1; i >= 0; i--) {
      const item = this.parked[i];
      item.parent.insertBefore(item.el, item.next);
    }
    this.parked = [];
  }

  private park(el: HTMLElement): void {
    if (!el.parentNode) return;
    this.parked.push({ el, parent: el.parentNode, next: el.nextSibling });
    this.body.appendChild(el);
  }

  private syncTabButtons(): void {
    for (const btn of document.querySelectorAll<HTMLButtonElement>("#mobile-bar [data-mobile-tab]")) {
      const active = btn.dataset.mobileTab === this.tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  private onHandleDown(ev: PointerEvent): void {
    this.dragging = true;
    this.dragStartY = ev.clientY;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
  }

  private onHandleMove(ev: PointerEvent): void {
    if (!this.dragging) return;
    const dy = ev.clientY - this.dragStartY;
    if (dy > 56) {
      this.dragging = false;
      this.close();
    } else if (dy < -36 && !this.expanded) {
      this.dragging = false;
      this.toggleExpanded();
    } else if (dy > 36 && this.expanded) {
      this.dragging = false;
      this.toggleExpanded();
    }
  }

  private onHandleUp(ev: PointerEvent): void {
    this.dragging = false;
    try {
      (ev.currentTarget as HTMLElement).releasePointerCapture(ev.pointerId);
    } catch {
      /* already released */
    }
  }
}

export function mobileTabNodes(tab: MobileTab): HTMLElement[] {
  const byId = (id: string) => document.getElementById(id);
  if (tab === "layers") {
    const body = document.querySelector<HTMLElement>("#panel-left .panel-body");
    return body ? [body] : [];
  }
  if (tab === "seismic") {
    const player = byId("player");
    const core = byId("seismic-core");
    const eventActive = Boolean(player?.querySelector("#player-title")?.textContent && player.querySelector("#player-title")?.textContent !== "No event selected");
    return (eventActive ? [player, core] : [core]).filter((el): el is HTMLElement => Boolean(el));
  }
  if (tab === "gravity") {
    return [byId("gravity-block"), byId("gravity-transect"), byId("transect-panel")].filter(
      (el): el is HTMLElement => Boolean(el),
    );
  }
  if (tab === "radar") {
    return [byId("radar-block"), byId("radar-panel")].filter((el): el is HTMLElement => Boolean(el));
  }
  if (tab === "tour") {
    return [byId("tour")].filter((el): el is HTMLElement => Boolean(el));
  }
  return [byId("astro-block"), byId("time-scrubber")].filter((el): el is HTMLElement => Boolean(el));
}
