import type { SelectionSession } from "./atoms"
import type { Config } from "@/types/config/config"
import { useAtomValue } from "jotai"
import { useCallback } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { useSelectionCustomActionPopover } from "./custom-action-button/provider"
import { useSelectionTranslationPopover } from "./translate-button/provider"

// A term is at most this many words ("give up", "in spite of")...
const MAX_TERM_WORDS = 3
// ...or, in a script written without spaces (Chinese, Japanese), characters.
const MAX_UNSPACED_TERM_CHARACTERS = 6
const MAX_TERM_CHARACTERS = 50

const EDGE_PUNCTUATION = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu
// A line break, a CJK clause mark, or a Latin one followed by a space.
const CLAUSE_BREAK = /[\n\r。，、；：！？]|[,;:!?.]\s/u
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

// Whether a selection reads as a term to look up rather than text to translate.
export function isLookupTerm(text: string) {
  const term = text.replace(EDGE_PUNCTUATION, "")
  if (term === "" || term.length > MAX_TERM_CHARACTERS || !/\p{L}/u.test(term)) {
    return false
  }
  if (CLAUSE_BREAK.test(term)) {
    return false
  }
  const words = term.split(/\s+/u)
  if (words.length > 1) {
    return words.length <= MAX_TERM_WORDS
  }
  return !UNSPACED_SCRIPT.test(term) || term.length <= MAX_UNSPACED_TERM_CHARACTERS
}

export type SelectionAutoOpenTarget = "dictionary" | "translate"

// What a finished selection opens: the dictionary for a term, the translation
// for anything longer. A term falls back to the translation while the
// dictionary is off; longer text opens nothing while the translation is off.
export function getSelectionAutoOpenTarget(
  text: string,
  selectionToolbar: Config["selectionToolbar"],
): SelectionAutoOpenTarget | null {
  const translateEnabled = selectionToolbar.features.translate.enabled
  if (isLookupTerm(text) && getBuiltInDictionaryAction(selectionToolbar).enabled !== false) {
    return "dictionary"
  }
  return translateEnabled ? "translate" : null
}

// Opens the dictionary or the translation for a selection, in place of the
// toolbar.
export function useSelectionAutoOpen() {
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const { openSelectionTranslation } = useSelectionTranslationPopover()
  const { openSelectionCustomAction } = useSelectionCustomActionPopover()

  return useCallback(
    (session: SelectionSession, anchor: { x: number; y: number }) => {
      const target = getSelectionAutoOpenTarget(session.selectionSnapshot.text, selectionToolbar)
      if (target === "dictionary") {
        openSelectionCustomAction(BUILT_IN_DICTIONARY_ACTION_ID, session, anchor)
      } else if (target === "translate") {
        openSelectionTranslation(session, anchor)
      }
    },
    [openSelectionCustomAction, openSelectionTranslation, selectionToolbar],
  )
}
