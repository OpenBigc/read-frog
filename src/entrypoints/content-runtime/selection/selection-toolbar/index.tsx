import type { EbookBridgeSelectionPayload } from "@read-frog/definitions"
import type { SelectionSession } from "./atoms"
import type { ModalDialogHostController } from "./modal-dialog-host"
import type { DeferredSelectionOpenDetail } from "@/utils/constants/selection"
import { useAtomValue, useSetAtom } from "jotai"
import { useCallback, useEffect, useEffectEvent, useRef } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { NOTRANSLATE_CLASS } from "@/utils/constants/dom-labels"
import {
  DEFERRED_SELECTION_OPEN_EVENT,
  EXTERNAL_SELECTION_CLEAR_EVENT,
  EXTERNAL_SELECTION_OPEN_EVENT,
  SELECTION_TOOLBAR_READY_EVENT,
} from "@/utils/constants/selection"
import { SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE } from "@/utils/constants/selection-overlay-layers"
import { cn } from "@/utils/styles/utils"
import { urlMatchesPattern } from "@/utils/url-pattern"
import { buildContextSnapshot, readSelectionSnapshot } from "../utils"
import { clearSelectionStateAtom, createSelectionSession, selectionSessionAtom } from "./atoms"
import { useSelectionAutoOpen } from "./auto-open"
import { createModalDialogHostController } from "./modal-dialog-host"
import { getSelectionAnchor } from "./use-selection-open-request"

const SELECTION_GUARD_INTERACTIVE_SELECTOR = [
  "button",
  '[role="button"]',
  "a[href]",
  "input",
  "textarea",
  "select",
  "summary",
  "video",
].join(", ")

const SELECTION_OVERLAY_ROOT_SELECTOR = `[${SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE}]`

function getInteractiveGuardTarget(event: MouseEvent) {
  const eventPath = event.composedPath()

  for (const node of eventPath) {
    if (!(node instanceof Element)) {
      continue
    }

    if (node.matches(SELECTION_GUARD_INTERACTIVE_SELECTOR)) {
      return node
    }

    const closestInteractive = node.closest(SELECTION_GUARD_INTERACTIVE_SELECTOR)
    if (closestInteractive) {
      return closestInteractive
    }
  }

  if (!(event.target instanceof Element)) {
    return null
  }

  if (event.target.matches(SELECTION_GUARD_INTERACTIVE_SELECTOR)) {
    return event.target
  }

  return event.target.closest(SELECTION_GUARD_INTERACTIVE_SELECTOR)
}

function getSelectionOverlayShadowRoot(overlayContainer: HTMLElement | null) {
  const root = overlayContainer?.getRootNode()
  return root instanceof ShadowRoot ? root : null
}

function getNearestSelectionOverlayElement(node: Node | null) {
  let current: Node | null = node

  while (current) {
    if (current instanceof Element) {
      return current
    }

    const root = current.getRootNode()
    current = current.parentNode ?? (root instanceof ShadowRoot ? root.host : null)
  }

  return null
}

function isNodeDirectlyInsideSelectionOverlay(
  node: Node,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  if (overlayContainer?.contains(node)) {
    return true
  }

  const overlayElement = getNearestSelectionOverlayElement(node)
  if (overlayElement?.closest(SELECTION_OVERLAY_ROOT_SELECTOR)) {
    return true
  }

  if (!overlayShadowRoot) {
    return false
  }

  return node === overlayShadowRoot || node.getRootNode() === overlayShadowRoot
}

function isNodeInsideSelectionOverlay(
  node: Node | null,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  // A shadow root nested inside the overlay (a custom action's layout renders
  // in one) hides its nodes from `contains`, `closest` and the root check, so
  // each enclosing shadow host is checked in turn.
  let current = node
  while (current) {
    if (isNodeDirectlyInsideSelectionOverlay(current, overlayContainer, overlayShadowRoot)) {
      return true
    }

    const root = current.getRootNode()
    current = root instanceof ShadowRoot ? root.host : null
  }

  return false
}

function collectSelectionBoundaryNodes(selection: Selection) {
  const boundaryNodes = new Set<Node>()

  if (selection.anchorNode) {
    boundaryNodes.add(selection.anchorNode)
  }

  if (selection.focusNode) {
    boundaryNodes.add(selection.focusNode)
  }

  for (let index = 0; index < selection.rangeCount; index += 1) {
    try {
      const range = selection.getRangeAt(index)
      boundaryNodes.add(range.startContainer)
      boundaryNodes.add(range.endContainer)
    } catch {
      break
    }
  }

  return [...boundaryNodes]
}

function isSelectionInsideSelectionOverlay(
  selection: Selection | null,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  if (!selection) {
    return false
  }

  return collectSelectionBoundaryNodes(selection).some((node) =>
    isNodeInsideSelectionOverlay(node, overlayContainer, overlayShadowRoot),
  )
}

function isMouseEventInsideSelectionOverlay(
  event: MouseEvent,
  overlayContainer: HTMLElement | null,
  overlayShadowRoot: ShadowRoot | null,
) {
  const eventPath = event.composedPath()

  for (const node of eventPath) {
    if (
      node instanceof Node &&
      isNodeInsideSelectionOverlay(node, overlayContainer, overlayShadowRoot)
    ) {
      return true
    }
  }

  return isNodeInsideSelectionOverlay(
    event.target instanceof Node ? event.target : null,
    overlayContainer,
    overlayShadowRoot,
  )
}

function isEditingText() {
  const element = document.activeElement
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

// Watches the page's selection and, once one is made with the mouse, opens the
// dictionary for a term or the translation for longer text (see auto-open.ts)
// right away, with no toolbar to pick from. A selection being edited in a text
// field opens nothing; its shortcuts and context menu still work on it.
export function SelectionToolbar() {
  const overlayRootRef = useRef<HTMLDivElement>(null)
  const modalDialogHostControllerRef = useRef<ModalDialogHostController>(null)
  const isPointerDownInsideOverlayRef = useRef(false)
  const preserveSelectionStateRef = useRef(false)
  const setSelectionSession = useSetAtom(selectionSessionAtom)
  const clearSelectionState = useSetAtom(clearSelectionStateAtom)
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const isSiteDisabled = selectionToolbar.disabledSelectionToolbarPatterns?.some((pattern) =>
    urlMatchesPattern(window.location.href, pattern),
  )
  const autoOpen = useSelectionAutoOpen()

  const openForSelection = useEffectEvent(
    (session: SelectionSession, anchor: { x: number; y: number }) => {
      if (selectionToolbar.enabled && !isSiteDisabled) {
        autoOpen(session, anchor)
      }
    },
  )

  const placeHostForSelection = useCallback(
    (ranges: Parameters<ModalDialogHostController["placeForRanges"]>[0]) => {
      const root = overlayRootRef.current?.getRootNode()
      if (!(root instanceof ShadowRoot) || !(root.host instanceof HTMLElement)) {
        return
      }

      modalDialogHostControllerRef.current ??= createModalDialogHostController(root.host)
      modalDialogHostControllerRef.current.placeForRanges(ranges)
    },
    [],
  )

  useEffect(
    () => () => {
      modalDialogHostControllerRef.current?.dispose()
      modalDialogHostControllerRef.current = null
    },
    [],
  )

  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      if (isPointerDownInsideOverlayRef.current) {
        isPointerDownInsideOverlayRef.current = false
        preserveSelectionStateRef.current = true
        return
      }

      const interactiveTarget = getInteractiveGuardTarget(e)

      // Use requestAnimationFrame to delay selection check
      // This ensures selectionchange event fires first if text selection was cleared
      requestAnimationFrame(() => {
        const isInputOrTextarea =
          document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLTextAreaElement

        if (isInputOrTextarea && e.target !== document.activeElement) {
          return
        }

        // check if there is text selected
        const selection = window.getSelection()
        const overlayShadowRoot = getSelectionOverlayShadowRoot(overlayRootRef.current)

        if (
          isSelectionInsideSelectionOverlay(selection, overlayRootRef.current, overlayShadowRoot)
        ) {
          preserveSelectionStateRef.current = true
          return
        }

        const selectionSnapshot = readSelectionSnapshot(selection)

        // https://github.com/mengxi-ream/read-frog/issues/547
        // https://github.com/mengxi-ream/read-frog/pull/790
        if (
          !isInputOrTextarea &&
          interactiveTarget &&
          !selection?.containsNode(interactiveTarget, true)
        ) {
          return
        }

        if (!selectionSnapshot) {
          return
        }

        preserveSelectionStateRef.current = false
        const session = createSelectionSession(
          selectionSnapshot,
          buildContextSnapshot(selectionSnapshot),
        )
        setSelectionSession(session)
        if (!session || isEditingText()) {
          return
        }

        // Enter a native modal's top layer before the popover opens.
        placeHostForSelection(selectionSnapshot.ranges)
        openForSelection(session, getSelectionAnchor(session) ?? { x: e.clientX, y: e.clientY })
      })
    }

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 2) {
        return
      }

      const overlayShadowRoot = getSelectionOverlayShadowRoot(overlayRootRef.current)
      isPointerDownInsideOverlayRef.current = isMouseEventInsideSelectionOverlay(
        e,
        overlayRootRef.current,
        overlayShadowRoot,
      )

      if (isPointerDownInsideOverlayRef.current) {
        preserveSelectionStateRef.current = true
        return
      }

      preserveSelectionStateRef.current = false
      clearSelectionState()
    }

    const handleSelectionChange = () => {
      const selection = window.getSelection()
      const overlayShadowRoot = getSelectionOverlayShadowRoot(overlayRootRef.current)

      if (isSelectionInsideSelectionOverlay(selection, overlayRootRef.current, overlayShadowRoot)) {
        preserveSelectionStateRef.current = true
        return
      }

      // if the selected content is cleared, forget the selection
      if (!selection || selection.toString().trim().length === 0) {
        if (preserveSelectionStateRef.current) {
          return
        }

        clearSelectionState()
      }
    }

    const handleDeferredSelection = (event: Event) => {
      const detail = (event as CustomEvent<DeferredSelectionOpenDetail>).detail
      if (
        !detail ||
        typeof detail.text !== "string" ||
        !Number.isFinite(detail.x) ||
        !Number.isFinite(detail.y)
      )
        return
      if (window.getSelection()?.toString() !== detail.text) return
      handleMouseUp(new MouseEvent("mouseup", { clientX: detail.x, clientY: detail.y }))
    }

    document.addEventListener("mouseup", handleMouseUp)
    document.addEventListener("mousedown", handleMouseDown)
    document.addEventListener("selectionchange", handleSelectionChange)
    window.addEventListener(DEFERRED_SELECTION_OPEN_EVENT, handleDeferredSelection)
    window.__READ_FROG_SELECTION_TOOLBAR_READY__ = true
    window.dispatchEvent(new CustomEvent(SELECTION_TOOLBAR_READY_EVENT))

    return () => {
      window.__READ_FROG_SELECTION_TOOLBAR_READY__ = false
      window.removeEventListener(DEFERRED_SELECTION_OPEN_EVENT, handleDeferredSelection)
      document.removeEventListener("mouseup", handleMouseUp)
      document.removeEventListener("mousedown", handleMouseDown)
      document.removeEventListener("selectionchange", handleSelectionChange)
    }
  }, [clearSelectionState, placeHostForSelection, setSelectionSession])

  // External selections (e.g. the readfrog.app ebook reader) relay in-book
  // selections that never touch this frame's Selection API, so they enter
  // through CustomEvents and open like a mouse selection does
  useEffect(() => {
    const handleExternalSelectionOpen = (e: Event) => {
      const detail = (e as CustomEvent<EbookBridgeSelectionPayload>).detail
      if (!detail) {
        return
      }

      const paragraphs =
        detail.contextParagraphs.length > 0 ? detail.contextParagraphs : [detail.text]

      preserveSelectionStateRef.current = false
      const session = createSelectionSession(
        { text: detail.text, ranges: [] },
        { text: paragraphs.join("\n\n"), paragraphs },
      )
      setSelectionSession(session)
      if (session) {
        openForSelection(session, detail.anchor)
      }
    }

    const handleExternalSelectionClear = () => {
      // Bridged clears only fire for in-book actions (mousedown, collapsed
      // selection, page turn) — the same intent as a top-frame mousedown
      // outside the overlay, so reset the preserve flag like handleMouseDown
      // does instead of letting a stale flag swallow the dismissal.
      preserveSelectionStateRef.current = false
      clearSelectionState()
    }

    window.addEventListener(EXTERNAL_SELECTION_OPEN_EVENT, handleExternalSelectionOpen)
    window.addEventListener(EXTERNAL_SELECTION_CLEAR_EVENT, handleExternalSelectionClear)

    return () => {
      window.removeEventListener(EXTERNAL_SELECTION_OPEN_EVENT, handleExternalSelectionOpen)
      window.removeEventListener(EXTERNAL_SELECTION_CLEAR_EVENT, handleExternalSelectionClear)
    }
  }, [clearSelectionState, setSelectionSession])

  // Marks the extension's overlay in this shadow root: selections and presses
  // inside it (in an open popover) are not the page's.
  return (
    <div
      ref={overlayRootRef}
      className={cn(NOTRANSLATE_CLASS, "pointer-events-none fixed h-0 w-0")}
      {...{ [SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE]: "" }}
    />
  )
}
