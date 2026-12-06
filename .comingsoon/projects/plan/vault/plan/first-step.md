---
id: first-step
title: Eval-набор и базовый замер качества генерации
cluster: tech
gate: now
status: missing
priority: 1
requires: [goal]
---

Зачем: «качество плохое» нужно превратить в число, иначе непонятно, помогают ли правки промпта.

Что сделать:
- 12–15 эталонных сценариев: API + Lambda, static site, загрузки в S3, CRUD на Dynamo, Queue + consumer, Cron, Bucket + Function через `link`; follow-up шаги вроде «добавь очередь» и «убери бакет»; плюс stub-сценарии без репозитория.
- Скрипт прогона: generate-infrastructure → статические проверки → validate (`tsc`) в воркере.
- Метрики: pass@1, доля прошедших после ретраев, частота запрещённых v2-паттернов, нарушения allowlist.

Готово, когда: базовые цифры записаны в заметки этого узла, а цели для [[quality-rerun]] выставлены от них.
