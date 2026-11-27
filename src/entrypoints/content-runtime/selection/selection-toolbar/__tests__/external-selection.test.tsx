// @vitest-environment jsdom
import type { EbookBridgeSelectionPayload } from "@read-frog/definitions"
import { act, cleanup, render } from "@testing-library/react"
import { atom, getDefaultStore } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  EXTERNAL_SELECTION_CLEAR_EVENT,
  EXTERNAL_SELECTION_OPEN_EVENT,
} from "@/utils/constants/selection"
import { selectionSessionAtom } from "../atoms"
import { SelectionToolbar } from "../index"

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

const EXTERNAL_PAYLOAD: EbookBridgeSelectionPayload = {
  requestId: "req-1",
  text: "Selected ebook text",
  contextParagraphs: ["Paragraph one", "Paragraph two"],
  rect: { top: 120, left: 40, width: 200, height: 18 },
  anchor: { x: 240, y: 138 },
  direction: "bottom-right",
  bookTitle: "Some Book",
}

async function dispatchExternalOpen(payload: EbookBridgeSelectionPayload) {
  await act(async () => {
    window.dispatchEvent(new CustomEvent(EXTERNAL_SELECTION_OPEN_EVENT, { detail: payload }))
  })
}

async function dispatchExternalClear() {
  await act(async () => {
    window.dispatchEvent(new CustomEvent(EXTERNAL_SELECTION_CLEAR_EVENT))
  })
}

describe("selectionToolbar - external selection source", () => {
  const store = getDefaultStore()

  beforeEach(() => {
    store.set(selectionSessionAtom, null)
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("opens at the payload's anchor with a session built from the payload", async () => {
    render(<SelectionToolbar />)

    await dispatchExternalOpen(EXTERNAL_PAYLOAD)

    const session = store.get(selectionSessionAtom)
    expect(autoOpen).toHaveBeenCalledWith(session, EXTERNAL_PAYLOAD.anchor)
    expect(session?.selectionSnapshot.text).toBe(EXTERNAL_PAYLOAD.text)
    expect(session?.selectionSnapshot.ranges).toEqual([])
    expect(session?.contextSnapshot.paragraphs).toEqual(EXTERNAL_PAYLOAD.contextParagraphs)
    expect(session?.contextSnapshot.text).toBe(EXTERNAL_PAYLOAD.contextParagraphs.join("\n\n"))
  })

  it("falls back to the selected text when no context paragraphs are provided", async () => {
    render(<SelectionToolbar />)

    await dispatchExternalOpen({ ...EXTERNAL_PAYLOAD, contextParagraphs: [] })

    const session = store.get(selectionSessionAtom)
    expect(session?.contextSnapshot.paragraphs).toEqual([EXTERNAL_PAYLOAD.text])
    expect(session?.contextSnapshot.text).toBe(EXTERNAL_PAYLOAD.text)
  })

  it("opens again for each repeated selection", async () => {
    render(<SelectionToolbar />)

    await dispatchExternalOpen(EXTERNAL_PAYLOAD)
    await dispatchExternalOpen({
      ...EXTERNAL_PAYLOAD,
      requestId: "req-2",
      text: "Another passage",
      anchor: { x: 80, y: 90 },
    })

    expect(autoOpen).toHaveBeenCalledTimes(2)
    expect(autoOpen.mock.calls[1]?.[0].selectionSnapshot.text).toBe("Another passage")
    expect(autoOpen.mock.calls[1]?.[1]).toEqual({ x: 80, y: 90 })
  })

  it("clears the session on the external clear event", async () => {
    render(<SelectionToolbar />)

    await dispatchExternalOpen(EXTERNAL_PAYLOAD)
    await dispatchExternalClear()

    expect(store.get(selectionSessionAtom)).toBeNull()
  })
})
