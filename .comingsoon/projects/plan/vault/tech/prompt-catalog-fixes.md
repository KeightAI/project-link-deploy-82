---
id: prompt-catalog-fixes
title: Исправить каталог компонентов и примеры в промпте
cluster: tech
gate: now
status: missing
priority: 1
requires: [first-step]
---

Зачем: в промпте есть фактические ошибки, и модель их копирует.

Что сделать:
- `sst.aws.Router` подан как «HTTP API» со ссылкой на apigatewayv2. HTTP API — это `sst.aws.ApiGatewayV2`, а Router — это CloudFront.
- Добавить отсутствующие компоненты: Queue, Cron, StaticSite.
- Нет `link: [...]` — основной идиомы v3 для доступа к ресурсам; вместо неё модель пишет ручной `environment`.
- В `generate-infrastructure/index.ts` repoContext требует «wire env vars into sst.aws.Nextjs» для любого фреймворка.
- По одному короткому примеру на каждый компонент allowlist; каждый пример проверить через `tsc`.

Готово, когда: все примеры в промпте компилируются, а сценарии с API, очередью и cron в eval проходят.
