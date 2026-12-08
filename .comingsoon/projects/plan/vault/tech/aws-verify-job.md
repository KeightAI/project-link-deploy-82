---
id: aws-verify-job
title: Проверка подключения AWS (connect-aws + job verify_aws)
cluster: tech
gate: now
status: partial
priority: 1
requires: [aws-role-template, aws-connections-schema]
---

Зачем: ошибку в подключении нужно поймать до деплоя, а не на 20-й минуте `sst deploy`.

Что сделать:
- Edge function `connect-aws` создаёт запись с новым external_id и ставит задание `job_type: 'verify_aws'`.
- Воркер выполняет AssumeRole с ExternalId, затем GetCallerIdentity, и записывает статус `verified` и account_id.
- Ошибки — человеческим текстом: «нет доверия», «неверный ExternalId», «роль не найдена».

Платформенные AWS-ключи остаются только в воркере.

Готово, когда: правильная роль получает `verified`, а неправильная — `failed` с понятной причиной.
