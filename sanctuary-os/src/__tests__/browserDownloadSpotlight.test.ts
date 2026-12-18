import { describe, expect, it } from "vitest";
import { INJECTED_BROWSER_SCRIPT } from "../side-panels/browserInjection";

interface MockNodeOpts {
  tagName?: string;
  id?: string;
  text?: string;
  attrs?: Record<string, string>;
  rect?: { left: number; top: number; width: number; height: number };
  computedStyle?: Record<string, string>;
}

function createMockDomEnvironment(candidatesConfig: MockNodeOpts[]) {
  const createdElements: any[] = [];
  const windowListeners: Record<string, Function[]> = {};

  const makeStyle = (initial: Record<string, string> = {}) => {
    const store: Record<string, string> = { ...initial };
    return new Proxy(store, {
      get(target, prop: string) {
        if (prop === "setProperty") {
          return (k: string, v: string) => {
            target[k] = String(v);
            const camel = k.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
            target[camel] = String(v);
          };
        }
        if (prop === "cssText") {
          return target.cssText || "";
        }
        return target[prop] ?? "";
      },
      set(target, prop: string, val: any) {
        target[prop] = String(val ?? "");
        return true;
      },
    });
  };

  const makeElement = (opts: MockNodeOpts = {}): any => {
    const attrs: Record<string, string> = { ...(opts.attrs || {}) };
    const children: any[] = [];
    const rectObj = opts.rect || { left: 120, top: 460, width: 320, height: 48 };
    const el: any = {
      tagName: (opts.tagName || "DIV").toUpperCase(),
      id: opts.id || "",
      innerText: opts.text || "",
      textContent: opts.text || "",
      href: attrs.href || "",
      isConnected: true,
      parentElement: null,
      children,
      firstChild: null,
      offsetWidth: 260,
      offsetHeight: 36,
      scrollHeight: 1600,
      clientHeight: 900,
      scrollTop: 0,
      style: makeStyle(opts.computedStyle),
      __computed: {
        display: "flex",
        visibility: "visible",
        opacity: "1",
        borderRadius: "12px",
        backgroundColor: "rgb(22, 26, 34)",
        borderTopWidth: "1px",
        outlineWidth: "0px",
        overflowY: "visible",
        ...(opts.computedStyle || {}),
      },
      setAttribute(k: string, v: string) {
        attrs[k] = String(v);
        if (k === "id") el.id = String(v);
      },
      getAttribute(k: string) {
        return k in attrs ? attrs[k] : null;
      },
      hasAttribute(k: string) {
        return k in attrs;
      },
      removeAttribute(k: string) {
        delete attrs[k];
      },
      appendChild(child: any) {
        child.parentElement = el;
        children.push(child);
        el.firstChild = children[0] || null;
        return child;
      },
      removeChild(child: any) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        el.firstChild = children[0] || null;
        return child;
      },
      remove() {
        if (el.parentElement) {
          el.parentElement.removeChild(el);
          el.parentElement = null;
        }
      },
      contains(other: any) {
        let cur = other;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelectorAll() {
        return [el];
      },
      getBoundingClientRect() {
        return {
          left: rectObj.left,
          top: rectObj.top,
          width: rectObj.width,
          height: rectObj.height,
          right: rectObj.left + rectObj.width,
          bottom: rectObj.top + rectObj.height,
        };
      },
      attachShadow() {
        const shadowRoot = makeElement({ tagName: "SHADOW-ROOT" });
        el.shadowRoot = shadowRoot;
        return shadowRoot;
      },
      animate() {
        return { cancel() {} };
      },
    };
    createdElements.push(el);
    return el;
  };

  const docEl = makeElement({ tagName: "HTML" });
  const headEl = makeElement({ tagName: "HEAD" });
  const bodyEl = makeElement({ tagName: "BODY" });
  docEl.appendChild(headEl);
  docEl.appendChild(bodyEl);

  const candidateEls = candidatesConfig.map((cfg) => {
    const node = makeElement(cfg);
    bodyEl.appendChild(node);
    return node;
  });

  const findById = (root: any, targetId: string): any => {
    if (!root) return null;
    if (root.id === targetId) return root;
    for (const c of root.children || []) {
      const hit = findById(c, targetId);
      if (hit) return hit;
    }
    return null;
  };

  const documentMock: any = {
    documentElement: docEl,
    head: headEl,
    body: bodyEl,
    scrollingElement: docEl,
    createElement: (tag: string) => makeElement({ tagName: tag }),
    createElementNS: (_ns: string, tag: string) => makeElement({ tagName: tag }),
    getElementById: (id: string) => findById(docEl, id),
    querySelector: () => null,
    querySelectorAll: (sel: string) => {
      if (sel.includes("details:not([open])")) return [];
      return candidateEls;
    },
    addEventListener: () => {},
    dispatchEvent: () => true,
  };

  const windowMock: any = {
    location: {
      href: "https://example.com/creator/posts/core-ui-utility-159",
      pathname: "/creator/posts/core-ui-utility-159",
      search: "",
      hash: "",
    },
    history: {
      replaceState: () => {},
      pushState: () => {},
      back: () => {},
    },
    innerWidth: 960,
    innerHeight: 820,
    scrollY: 0,
    scrollTo: () => {},
    getComputedStyle: (node: any) => node?.__computed || {},
    addEventListener: (evt: string, fn: Function) => {
      if (!windowListeners[evt]) windowListeners[evt] = [];
      windowListeners[evt].push(fn);
    },
    requestAnimationFrame: (cb: Function) => {
      cb(16);
      return 1;
    },
    cancelAnimationFrame: () => {},
    performance: { now: () => 100 },
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  windowMock.window = windowMock;
  windowMock.document = documentMock;
  windowMock.Element = { prototype: {} };
  windowMock.Document = { prototype: {} };

  return { windowMock, documentMock, candidateEls, windowListeners };
}

function buildExecutableScript(opts?: {
  isLight?: boolean;
  accent?: [number, number, number];
  frame?: [number, number, number];
  text?: [number, number, number];
}) {
  const isLight = opts?.isLight ?? false;
  const accent = opts?.accent ?? [56, 189, 248];
  const frame = opts?.frame ?? [12, 17, 28];
  const text = opts?.text ?? (isLight ? [15, 23, 42] : [248, 250, 252]);

  return INJECTED_BROWSER_SCRIPT.replace(/__OS_BG_R__/g, String(frame[0]))
    .replace(/__OS_BG_G__/g, String(frame[1]))
    .replace(/__OS_BG_B__/g, String(frame[2]))
    .replace(/__OS_FRAME_R__/g, String(frame[0]))
    .replace(/__OS_FRAME_G__/g, String(frame[1]))
    .replace(/__OS_FRAME_B__/g, String(frame[2]))
    .replace(/__OS_ACCENT_R__/g, String(accent[0]))
    .replace(/__OS_ACCENT_G__/g, String(accent[1]))
    .replace(/__OS_ACCENT_B__/g, String(accent[2]))
    .replace(/__OS_TEXT_R__/g, String(text[0]))
    .replace(/__OS_TEXT_G__/g, String(text[1]))
    .replace(/__OS_TEXT_B__/g, String(text[2]))
    .replace(/__OS_IS_LIGHT__/g, String(isLight))
    .replace(/__OS_DIM_BRIGHT__/g, "false")
    .replace(
      /__SANCTUARY_CHAMELEON_TOKENS__/g,
      JSON.stringify({
        dropdownBg: isLight ? "rgba(244, 247, 252, 0.86)" : "rgba(12, 22, 38, 0.74)",
        dropdownGradient: "linear-gradient(155deg, rgba(255,255,255,0.06) 0%, transparent 100%)",
        borderTop: "rgba(255, 255, 255, 0.24)",
        borderLeft: "rgba(255, 255, 255, 0.16)",
        borderRight: "rgba(255, 255, 255, 0.09)",
        borderBottom: "rgba(255, 255, 255, 0.12)",
        dropdownShadow: "0 20px 44px -10px rgba(0, 0, 0, 0.52)",
        liveBlur: "20px",
        iconBg: "rgba(255, 255, 255, 0.08)",
        iconBorder: "rgba(255, 255, 255, 0.20)",
        iconShadow: "inset 0 1px 0 0 rgba(255, 255, 255, 0.22)",
        itemHover: "rgba(255, 255, 255, 0.08)",
        inputBg: "rgba(255, 255, 255, 0.06)",
        accent: `rgb(${accent[0]}, ${accent[1]}, ${accent[2]})`,
        text: `rgb(${text[0]}, ${text[1]}, ${text[2]})`,
        subtext: isLight ? "#475569" : "#94a3b8",
        fontFamily: "Inter, system-ui, sans-serif",
        radius: "14px",
      })
    )
    .replace(
      /__SANCTUARY_CTX_LABELS__/g,
      JSON.stringify({
        openLinkNewTab: "Open Link in New Tab",
        copyLinkAddress: "Copy Link Address",
        copyVideoUrl: "Copy Video URL",
        cut: "Cut",
        copy: "Copy",
        selectAll: "Select All",
        reloadPage: "Reload Page",
        goBack: "Back",
        download: "Download",
      })
    )
    .replace(
      /__SANCTUARY_FINDER_LABELS__/g,
      JSON.stringify({
        download: "Download",
        prev: "Prev",
        next: "Next",
        close: "Close",
        noneFound: "No direct downloads detected on this page",
      })
    )
    .replace(/__SANCTUARY_DOWNLOAD_EXTS__/g, JSON.stringify(["modpkg", "bundle"]))
    .replace(/__SANCTUARY_BROWSER_NONCE__/g, "a1b2c3d4e5f60718");
}

describe("SidePanelBrowser Cinema Spotlight Download Finder", () => {
  it("prioritizes concrete file attachments & Guided Queue hints above generic Download All buttons and renders an isolated Shadow DOM spotlight + Chameleon glass HUD pill", () => {
    const { windowMock, documentMock, windowListeners } = createMockDomEnvironment([
      {
        tagName: "A",
        text: "Join now",
        attrs: { href: "https://example.com/join" },
        rect: { left: 720, top: 24, width: 88, height: 36 },
      },
      {
        tagName: "A",
        text: "Log in",
        attrs: { href: "https://example.com/login" },
        rect: { left: 820, top: 24, width: 76, height: 36 },
      },
      {
        tagName: "BUTTON",
        text: "Download all",
        rect: { left: 760, top: 430, width: 120, height: 34 },
      },
      {
        tagName: "A",
        text: "Core_UI_Utility_v1.59.1.zip",
        attrs: {
          href: "https://example.com/file?h=26240068&file=1",
          "data-tag": "post-attachment-link",
        },
        rect: { left: 80, top: 486, width: 640, height: 54 },
      },
    ]);

    const scriptSource = buildExecutableScript({
      isLight: false,
      accent: [12, 14, 18], // Intentionally ultra-dark custom accent to verify contrast-safe luminance lifting
      frame: [10, 15, 26],
    });

    const runner = new Function(
      "window",
      "document",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
      "setTimeout",
      "clearTimeout",
      "Element",
      "Document",
      scriptSource
    );
    runner(
      windowMock,
      documentMock,
      windowMock.requestAnimationFrame,
      windowMock.cancelAnimationFrame,
      windowMock.performance,
      windowMock.setTimeout,
      windowMock.clearTimeout,
      windowMock.Element,
      windowMock.Document
    );

    const firstRaw = windowMock.__sanc_find_downloads(
      false,
      ["core_ui_utility"],
      1
    );
    const firstResult = JSON.parse(firstRaw);
    expect(firstResult).toEqual({ count: 2, index: 1 });

    // Host must be mounted on documentElement with Shadow DOM isolation & pointer-events: none for 1-click passthrough
    const host = documentMock.getElementById("sanc-dl-spotlight-host");
    expect(host).toBeTruthy();
    expect(host.shadowRoot).toBeTruthy();
    expect(host.style["pointer-events"]).toBe("none");
    expect(host.__sanc_refs.labelEl.textContent).toBe("Core_UI_Utility_v1.59.1.zip");
    expect(host.__sanc_refs.countEl.textContent).toBe("1 / 2");

    // Ultra-dark accent [12, 14, 18] must be contrast-lifted on dark curtains
    const cornerColor = host.__sanc_refs.corners[0].style.borderColor;
    expect(cornerColor).not.toBe("rgb(12, 14, 18)");

    // Cycling forward lands on "Download all" (2 / 2)
    const secondResult = JSON.parse(
      windowMock.__sanc_find_downloads(true, null, 1)
    );
    expect(secondResult).toEqual({ count: 2, index: 2 });
    expect(host.__sanc_refs.labelEl.textContent).toBe("Download all");
    expect(host.__sanc_refs.countEl.textContent).toBe("2 / 2");

    // Clicking anywhere on the page outside the HUD pill lets the click pass through and dismisses the spotlight
    for (const fn of windowListeners.pointerdown || []) {
      fn({ target: documentMock.body, composedPath: () => [documentMock.body] });
    }
    expect(windowMock.__sanc_dl_active_state).toBeNull();
    expect(host.style.opacity).toBe("0");
  });

  it("displays a localized Liquid Glass empty-state toast when zero downloads exist on a page", () => {
    const { windowMock, documentMock } = createMockDomEnvironment([
      {
        tagName: "A",
        text: "Download the Patreon App",
        attrs: { href: "https://example.com/app" },
        rect: { left: 100, top: 100, width: 200, height: 36 },
      },
    ]);
    // Simulate non-scrollable page so it goes straight to the empty notice
    documentMock.documentElement.scrollHeight = 700;

    const scriptSource = buildExecutableScript({
      isLight: true,
      accent: [250, 252, 255], // Ultra-pale accent on light Chameleon to verify contrast darkening
      frame: [244, 247, 252],
    });

    const runner = new Function(
      "window",
      "document",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
      "setTimeout",
      "clearTimeout",
      "Element",
      "Document",
      scriptSource
    );
    runner(
      windowMock,
      documentMock,
      windowMock.requestAnimationFrame,
      windowMock.cancelAnimationFrame,
      windowMock.performance,
      windowMock.setTimeout,
      windowMock.clearTimeout,
      windowMock.Element,
      windowMock.Document
    );

    const emptyResult = JSON.parse(windowMock.__sanc_find_downloads(false, [], 1));
    expect(emptyResult).toEqual({ count: 0, index: 0 });

    const host = documentMock.getElementById("sanc-dl-spotlight-host");
    expect(host).toBeTruthy();
    expect(host.__sanc_refs.aperture.style.display).toBe("none");
    expect(host.__sanc_refs.labelEl.textContent).toBe(
      "No direct downloads detected on this page"
    );
  });
});
