---
id: stub-generation-mode
title: Режим генерации stub: конфиг из описания человека
cluster: tech
gate: now
status: missing
priority: 1
requires: [prompt-unify, prompt-catalog-fixes]
---

Зачем: кнопка «Сгенерировать стабовый конфиг» не анализирует репозиторий, она строит конфиг из того, что предложил человек: описания или черновика `sst.config.ts`.

Что сделать: `mode: "stub"` в generate-infrastructure.
- Не вызывать analyze-repository и не строить repoContext.
- Если на входе черновик конфига, исправлять и дополнять его, а не переписывать.
- Allowlist MVP: Function, ApiGatewayV2, Bucket, Dynamo, Queue, Cron, StaticSite. Остальные компоненты отклонять с понятным сообщением.
- Handler-пути только в фиксированной структуре `stubs/…`; `removal: "remove"`.

Готово, когда: stub-сценарии eval проходят валидацию, а запрещённые компоненты отклоняются с объяснением.
