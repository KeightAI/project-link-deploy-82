---
id: prompt-unify
title: Единый системный промпт для всех ходов
cluster: tech
gate: now
status: missing
priority: 1
requires: [first-step]
---

Зачем: `getSystemPrompt` в `prompts.ts` на follow-up ходах (`!isFirstMessage`) отдаёт урезанный промпт. В нём нет правил SST v3, запрещённых паттернов, примеров, правила `next build --webpack` и инструкций по зависимостям. Из-за этого второе сообщение в чате регрессирует.

Что сделать: один базовый промпт и блоки по режиму: repo / stub / follow-up.

Готово, когда: follow-up сценарии eval не хуже первых ходов, а v2-паттерны в них не появляются.
