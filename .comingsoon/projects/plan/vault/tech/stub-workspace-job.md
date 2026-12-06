---
id: stub-workspace-job
title: Job stub: сборка стаб-проекта и деплой без репозитория
cluster: tech
gate: now
status: missing
priority: 1
requires: [stub-generation-mode, worker-assume-role]
---

Что сделать: `job_type: 'stub'` в воркере.
- Вместо `git clone` собирать workspace из шаблона: `package.json` с фиксированной версией `sst`, `tsconfig.json` и `sst.config.ts` из `generated_sst_config`.
- По ссылкам в конфиге генерировать заглушки: `handler: "stubs/api.handler"` → `stubs/api.ts`, отвечающий 200 JSON; `path` у StaticSite → `index.html`.
- Stage `stub-<short-id>`.
- Затем `tsc`, `sst install` и `sst deploy` с ролью пользователя ([[worker-assume-role]]).

Готово, когда: стаб из allowlist-компонентов разворачивается, а его Function и API отвечают.
