---
id: deploy-outputs
title: Все outputs деплоя вместо одного URL
cluster: tech
gate: now
status: missing
priority: 2
requires: [stub-workspace-job]
---

Зачем: `extractAndUpdateDeployedUrl` вытаскивает один URL, а у стаба их несколько: API, сайт, имена бакетов и очередей.

Что сделать: парсить outputs SST (значение, возвращаемое из `run()`) в `deployments.outputs` и показывать их списком с копированием.

Готово, когда: для стаба с API и StaticSite видны оба URL.
