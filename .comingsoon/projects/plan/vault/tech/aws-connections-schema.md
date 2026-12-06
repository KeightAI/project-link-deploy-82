---
id: aws-connections-schema
title: Таблица aws_connections и первая миграция
cluster: tech
gate: now
status: missing
priority: 1
requires: []
---

Зачем: подключения хранить негде, а миграций в репо нет совсем: схема живёт только в Supabase.

Что сделать:
- `supabase/migrations/` с таблицей `aws_connections`: user_id, role_arn, external_id, region, account_id, status pending/verified/failed, verified_at, error. RLS: доступ только владельцу.
- Добавить `deployments.aws_connection_id` и `deployments.outputs jsonb`.
- Перегенерировать `types.ts`, заодно в нём появятся отсутствующие `knowledge_*` таблицы.

Готово, когда: миграция применяется на чистой БД, а `types.ts` содержит новые таблицы.
