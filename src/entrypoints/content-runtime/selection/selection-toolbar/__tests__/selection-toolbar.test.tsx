// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react"
import { atom, getDefaultStore } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFERRED_SELECTION_OPEN_EVENT } from "@/utils/constants/selection"
import { SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE } from "@/utils/constants/selection-overlay-layers"
import { selectionSessionAtom } from "../atoms"
import { SelectionToolbar } from "../index"
import { MODAL_DIALOG_HOST_SLOT_ATTRIBUTE } from "../modal-dialog-host"

const MOCK_SELECTED_TEXT = "Selected Text"

const autoOpen = vi.hoisted(() =>
  vi.fn<(session: { selectionSnapshot: { text: string } }, anchor: unknown) => void>(),
)

vi.mock("../auto-open", () => ({
  useSelectionAutoOpen: () => autoOpen,
}))

// Mock atoms
vi.mock("@/utils/atoms/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/atoms/config")>()
  return {
    ...actual,
    configFieldsAtomMap: {
      ...actual.configFieldsAtomMap,
      selectionToolbar: atom({
        enabled: true,
        disabledSelectionToolbarPatterns: [],
        opacity: 100,
        features: {
          translate: {
            enabled: true,
            providerId: "google-translate-default",
            shortcut: "Alt+T",
          },
          speak: { enabled: false },
        },
        customActions: [],
      }),
    },
  }
})

const store = getDefaultStore()
const DEFAULT_SELECTION_TOOLBAR_CONFIG = store.get(configFieldsAtomMap.selectionToolbar)

describe("selectionToolbar - opening on a finished selection", () => {
  let originalRequestAnimationFrame: typeof requestAnimationFrame
  let rafCallbacks: FrameRequestCallback[]

  function setMockSelectionText(text: string, containsNode: (node: Node) => boolean = () => true) {
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: vi.fn<(...args: any[]) => any>(() => text),
      getRangeAt: () => ({
        startContainer: document.body,
        startOffset: 0,
        endContainer: document.body,
        endOffset: 1,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(containsNode),
    }))
  }

  beforeEach(async () => {
    await store.set(
      configFieldsAtomMap.selectionToolbar,
      structuredClone(DEFAULT_SELECTION_TOOLBAR_CONFIG),
    )
    store.set(selectionSessionAtom, null)

    // Mock requestAnimationFrame to execute callbacks synchronously
    rafCallbacks = []
    originalRequestAnimationFrame = window.requestAnimationFrame
    window.requestAnimationFrame = vi.fn<(...args: any[]) => any>(
      (callback: FrameRequestCallback) => {
        rafCallbacks.push(callback)
        return 0
      },
    )

    setMockSelectionText(MOCK_SELECTED_TEXT)
  })

  afterEach(() => {
    cleanup()
    window.requestAnimationFrame = originalRequestAnimationFrame
    rafCallbacks = []
    vi.clearAllMocks()
  })

  const flushFrames = () => {
    const callbacks = [...rafCallbacks]
    rafCallbacks = []
    callbacks.forEach((cb) => cb(0))
  }

  const triggerMouseUpWithSelection = async (target: Element, clientX = 100, clientY = 100) => {
    const mouseUpEvent = new MouseEvent("mouseup", {
      bubbles: true,
      clientX,
      clientY,
    })

    Object.defineProperty(mouseUpEvent, "target", {
      value: target,
      writable: false,
    })

    await act(async () => {
      target.dispatchEvent(mouseUpEvent)
      flushFrames()
    })
  }

  const recordedText = () => store.get(selectionSessionAtom)?.selectionSnapshot.text ?? null

  const expectOpened = (text = MOCK_SELECTED_TEXT) => {
    expect(autoOpen).toHaveBeenCalledOnce()
    expect(autoOpen.mock.calls[0]?.[0].selectionSnapshot.text).toBe(text)
  }

  const getOverlayRoot = () =>
    document.querySelector<HTMLElement>(`[${SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE}]`)

  it("replays a lazy iframe selection once the listeners are installed", async () => {
    const view = render(<SelectionToolbar />)
    expect(window.__READ_FROG_SELECTION_TOOLBAR_READY__).toBe(true)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(DEFERRED_SELECTION_OPEN_EVENT, {
          detail: { text: MOCK_SELECTED_TEXT, x: 100, y: 100 },
        }),
      )
      flushFrames()
    })
    expectOpened()
    view.unmount()
    expect(window.__READ_FROG_SELECTION_TOOLBAR_READY__).toBe(false)
  })

  it("ignores stale or malformed deferred selections", async () => {
    render(<SelectionToolbar />)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(DEFERRED_SELECTION_OPEN_EVENT, {
          detail: { text: "Old selection", x: 100, y: 100 },
        }),
      )
      window.dispatchEvent(
        new CustomEvent(DEFERRED_SELECTION_OPEN_EVENT, {
          detail: { text: MOCK_SELECTED_TEXT, x: Number.NaN, y: 100 },
        }),
      )
      flushFrames()
    })
    expect(autoOpen).not.toHaveBeenCalled()
  })

  it("keeps the overlay root collapsed to 0x0 so touch gestures are not stolen", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))

    expect(getOverlayRoot()).toHaveClass("fixed", "h-0", "w-0", "pointer-events-none")
    expect(getOverlayRoot()).not.toHaveClass("inset-0")
  })

  it("opens for a selection in a normal element, anchored at the cursor when the range has no box", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"), 120, 140)

    expectOpened()
    expect(autoOpen.mock.calls[0]?.[1]).toEqual({ x: 120, y: 140 })
    expect(recordedText()).toBe(MOCK_SELECTED_TEXT)
  })

  it("records the selection but opens nothing while the toolbar is disabled", async () => {
    await store.set(configFieldsAtomMap.selectionToolbar, {
      ...DEFAULT_SELECTION_TOOLBAR_CONFIG,
      enabled: false,
    })
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))

    expect(autoOpen).not.toHaveBeenCalled()
    expect(recordedText()).toBe(MOCK_SELECTED_TEXT)
  })

  it("opens nothing on a disabled site", async () => {
    await store.set(configFieldsAtomMap.selectionToolbar, {
      ...DEFAULT_SELECTION_TOOLBAR_CONFIG,
      disabledSelectionToolbarPatterns: [window.location.hostname],
    })
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))

    expect(autoOpen).not.toHaveBeenCalled()
  })

  it.each(["input", "textarea"])(
    "records a selection in a focused %s for its shortcuts, but opens nothing",
    async (tag) => {
      render(
        <div>
          <SelectionToolbar />
          {tag === "input" ? (
            <input data-testid="test-element" type="text" defaultValue={MOCK_SELECTED_TEXT} />
          ) : (
            <textarea data-testid="test-element" defaultValue={MOCK_SELECTED_TEXT} />
          )}
        </div>,
      )

      const element = screen.getByTestId("test-element")
      const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(element)
      // A text field's selection need not contain the click target.
      setMockSelectionText(MOCK_SELECTED_TEXT, () => false)

      await triggerMouseUpWithSelection(element)

      expect(autoOpen).not.toHaveBeenCalled()
      expect(recordedText()).toBe(MOCK_SELECTED_TEXT)
      spy.mockRestore()
    },
  )

  it("opens nothing for a selection in a contenteditable element", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element" contentEditable suppressContentEditableWarning>
          {MOCK_SELECTED_TEXT}
        </div>
      </div>,
    )

    const element = screen.getByTestId("test-element")
    Object.defineProperty(element, "isContentEditable", { value: true })
    const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(element)

    await triggerMouseUpWithSelection(element)

    expect(autoOpen).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it.each(["input", "textarea"])(
    "opens nothing when a %s is focused but the click target is outside it",
    async (tag) => {
      render(
        <div>
          <SelectionToolbar />
          {tag === "input" ? (
            <input data-testid="field" type="text" />
          ) : (
            <textarea data-testid="field" />
          )}
          <div data-testid="outside-div">Outside content</div>
        </div>,
      )

      const spy = vi
        .spyOn(document, "activeElement", "get")
        .mockReturnValue(screen.getByTestId("field"))

      await triggerMouseUpWithSelection(screen.getByTestId("outside-div"))

      expect(autoOpen).not.toHaveBeenCalled()
      expect(recordedText()).toBeNull()
      spy.mockRestore()
    },
  )

  it("opens nothing when no text is selected", async () => {
    setMockSelectionText("")

    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">Some text</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    expect(autoOpen).not.toHaveBeenCalled()
  })

  it("keeps the selection on right-click so the context menu can reuse it", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    const target = screen.getByTestId("test-element")
    await triggerMouseUpWithSelection(target)

    await act(async () => {
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2 }))
    })
    expect(recordedText()).toBe(MOCK_SELECTED_TEXT)

    await act(async () => {
      target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
    })
    expect(recordedText()).toBeNull()
  })

  it("forgets the selection once it is cleared", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="test-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    await triggerMouseUpWithSelection(screen.getByTestId("test-element"))
    expect(recordedText()).toBe(MOCK_SELECTED_TEXT)

    setMockSelectionText("")
    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    expect(recordedText()).toBeNull()
  })

  it("opens nothing when the selection does not contain the clicked button", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
        <button data-testid="click-button" type="button">
          <span data-testid="click-button-label">Click target</span>
        </button>
      </div>,
    )

    const clickButton = screen.getByTestId("click-button")
    setMockSelectionText(MOCK_SELECTED_TEXT, (node) => node !== clickButton)

    await triggerMouseUpWithSelection(clickButton)
    await triggerMouseUpWithSelection(screen.getByTestId("click-button-label"))
    expect(autoOpen).not.toHaveBeenCalled()
  })

  it("opens nothing when a preserved selection does not contain the clicked video player", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
        <video data-testid="video-player" />
      </div>,
    )

    const videoPlayer = screen.getByTestId("video-player")
    setMockSelectionText(MOCK_SELECTED_TEXT, (node) => node !== videoPlayer)

    await triggerMouseUpWithSelection(videoPlayer)
    expect(autoOpen).not.toHaveBeenCalled()
  })

  it("opens nothing when shadow DOM retargets button clicks to the host element", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    const shadowHost = document.createElement("read-frog-selection")
    const shadowButton = document.createElement("button")
    shadowButton.type = "button"
    let dispatchComplete = false

    setMockSelectionText(MOCK_SELECTED_TEXT, (node) => node !== shadowButton)

    const mouseUpEvent = new MouseEvent("mouseup", {
      bubbles: true,
      clientX: 100,
      clientY: 100,
      composed: true,
    })

    Object.defineProperty(mouseUpEvent, "target", {
      value: shadowHost,
      writable: false,
    })

    Object.defineProperty(mouseUpEvent, "composedPath", {
      value: () =>
        dispatchComplete ? [] : [shadowButton, shadowHost, document.body, document, window],
    })

    await act(async () => {
      document.dispatchEvent(mouseUpEvent)
      dispatchComplete = true
      flushFrames()
    })

    expect(autoOpen).not.toHaveBeenCalled()
  })

  it("opens nothing when selection boundaries are text nodes inside an overlay root", async () => {
    render(
      <div>
        <SelectionToolbar />
        <div data-testid="selected-element">{MOCK_SELECTED_TEXT}</div>
      </div>,
    )

    const overlayRoot = document.createElement("div")
    overlayRoot.setAttribute(SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE, "")
    const overlayTextElement = document.createElement("span")
    overlayTextElement.textContent = MOCK_SELECTED_TEXT
    overlayRoot.appendChild(overlayTextElement)
    document.body.appendChild(overlayRoot)

    const textNode = overlayTextElement.firstChild
    if (!textNode) {
      throw new Error("Missing overlay text node")
    }

    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      anchorNode: textNode,
      focusNode: textNode,
      rangeCount: 1,
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: MOCK_SELECTED_TEXT.length,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => true),
    }))

    await triggerMouseUpWithSelection(overlayTextElement)
    expect(autoOpen).not.toHaveBeenCalled()
    overlayRoot.remove()
  })

  it("opens nothing when the selection is inside a shadow root nested in the overlay", async () => {
    // Production shape: the popovers live in the extension's shadow root, and
    // a custom action layout renders in its own shadow root inside it.
    const extensionHost = document.createElement("read-frog-selection")
    const extensionRoot = extensionHost.attachShadow({ mode: "open" })
    const mount = document.createElement("div")
    const layoutHost = document.createElement("div")
    extensionRoot.append(mount, layoutHost)
    const layoutRoot = layoutHost.attachShadow({ mode: "open" })
    const layoutText = document.createElement("span")
    layoutText.textContent = MOCK_SELECTED_TEXT
    layoutRoot.append(layoutText)
    const pageElement = document.createElement("p")
    pageElement.textContent = "Page text"
    document.body.append(extensionHost, pageElement)

    render(<SelectionToolbar />, { container: mount })

    const textNode = layoutText.firstChild
    if (!textNode) {
      throw new Error("Missing layout text node")
    }

    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      anchorNode: textNode,
      focusNode: textNode,
      rangeCount: 1,
      toString: vi.fn<(...args: any[]) => any>(() => MOCK_SELECTED_TEXT),
      getRangeAt: () => ({
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: MOCK_SELECTED_TEXT.length,
      }),
      containsNode: vi.fn<(...args: any[]) => any>(() => true),
    }))

    await triggerMouseUpWithSelection(pageElement)

    expect(autoOpen).not.toHaveBeenCalled()
    extensionHost.remove()
    pageElement.remove()
  })

  it("opens when the selection contains the clicked button", async () => {
    render(
      <div>
        <SelectionToolbar />
        <button data-testid="click-button" type="button">
          <span data-testid="click-button-label">Selected button text</span>
        </button>
      </div>,
    )

    const clickButton = screen.getByTestId("click-button")
    setMockSelectionText(
      MOCK_SELECTED_TEXT,
      (node) => node === clickButton || clickButton.contains(node),
    )

    await triggerMouseUpWithSelection(screen.getByTestId("click-button-label"))
    expect(autoOpen).toHaveBeenCalledOnce()
  })

  it("moves its shadow host into a selected native modal before opening", async () => {
    const extensionHost = document.createElement("read-frog-selection")
    const shadowRoot = extensionHost.attachShadow({ mode: "open" })
    const mount = document.createElement("div")
    shadowRoot.append(mount)
    document.body.append(extensionHost)

    const dialog = document.createElement("dialog")
    const selectedText = document.createTextNode("Selected inside modal")
    const target = document.createElement("p")
    target.append(selectedText)
    dialog.append(target)
    dialog.open = true
    document.body.append(dialog)
    const matches = dialog.matches.bind(dialog)
    const matchesSpy = vi
      .spyOn(dialog, "matches")
      .mockImplementation((selector) => (selector === ":modal" ? true : matches(selector)))
    window.getSelection = vi.fn<(...args: any[]) => any>(() => ({
      toString: () => MOCK_SELECTED_TEXT,
      getRangeAt: () => ({
        startContainer: selectedText,
        startOffset: 0,
        endContainer: selectedText,
        endOffset: selectedText.length,
      }),
      containsNode: () => true,
    }))

    let hostInModalWhenOpened = false
    autoOpen.mockImplementationOnce(() => {
      const slot = dialog.querySelector(`[${MODAL_DIALOG_HOST_SLOT_ATTRIBUTE}]`)
      hostInModalWhenOpened = slot?.contains(extensionHost) ?? false
    })

    render(<SelectionToolbar />, { container: mount })
    await triggerMouseUpWithSelection(target)

    expectOpened()
    expect(hostInModalWhenOpened).toBe(true)
    matchesSpy.mockRestore()
    dialog.remove()
    extensionHost.remove()
  })
})
