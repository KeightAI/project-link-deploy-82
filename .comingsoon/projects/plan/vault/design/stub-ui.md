---
id: stub-ui
title: Кнопка «Сгенерировать стабовый конфиг» и флоу стаба
cluster: design
gate: now
status: missing
priority: 1
requires: [stub-generation-mode, aws-connect-ui]
---

Что сделать: отдельный вход, где не нужно выбирать репозиторий.
- Поле: описание инфраструктуры или свой `sst.config.ts`.
- Выбор AWS-подключения и региона.
- Превью конфига в `CodePreviewPanel` со статусом валидации.
- «Развернуть стаб»: прогресс по статусам, логи, outputs ([[deploy-outputs]]), «Удалить стаб» ([[stub-teardown]]).

Готово, когда: весь путь от описания до работающего URL проходит на одном экране.
