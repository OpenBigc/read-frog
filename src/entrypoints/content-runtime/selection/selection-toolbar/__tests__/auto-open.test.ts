import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getSelectionAutoOpenTarget, isLookupTerm } from "../auto-open"

describe("isLookupTerm", () => {
  it.each([
    "serendipity",
    "well-known",
    "don't",
    "U.S.",
    "“ubiquitous,”",
    "give up",
    "in spite of",
    "勉強",
    "学习",
  ])("reads %j as a term", (text) => {
    expect(isLookupTerm(text)).toBe(true)
  })

  it.each([
    "",
    "   ",
    "2024",
    "...",
    "four words in here",
    "Hello, world",
    "Stop. Go",
    "one\ntwo",
    "我喜欢学习中文",
    "你好，世界",
    "x".repeat(51),
  ])("reads %j as text to translate", (text) => {
    expect(isLookupTerm(text)).toBe(false)
  })
})

describe("getSelectionAutoOpenTarget", () => {
  const toolbar = (edit: (selectionToolbar: typeof DEFAULT_CONFIG.selectionToolbar) => void) => {
    const selectionToolbar = structuredClone(DEFAULT_CONFIG.selectionToolbar)
    edit(selectionToolbar)
    return selectionToolbar
  }

  it("opens the dictionary for a term and the translation for a sentence", () => {
    const selectionToolbar = toolbar(() => {})
    expect(getSelectionAutoOpenTarget("serendipity", selectionToolbar)).toBe("dictionary")
    expect(getSelectionAutoOpenTarget("This is a sentence.", selectionToolbar)).toBe("translate")
  })

  it("translates a term while the dictionary is off", () => {
    const selectionToolbar = toolbar((t) => {
      t.builtInActions.dictionary.enabled = false
    })
    expect(getSelectionAutoOpenTarget("serendipity", selectionToolbar)).toBe("translate")
  })

  it("opens nothing for a sentence while the translation is off", () => {
    const selectionToolbar = toolbar((t) => {
      t.features.translate.enabled = false
    })
    expect(getSelectionAutoOpenTarget("This is a sentence.", selectionToolbar)).toBeNull()
    expect(getSelectionAutoOpenTarget("serendipity", selectionToolbar)).toBe("dictionary")
  })
})
