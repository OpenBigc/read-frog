---
"@read-frog/extension": patch
---

fix(providers): request `json_object` instead of `json_schema` from OpenAI-compatible providers, so custom actions work on endpoints such as DeepSeek that reject `json_schema`
