---
id: stub-teardown
title: Удаление стаба (job remove)
cluster: tech
gate: now
status: missing
priority: 1
requires: [stub-workspace-job]
---

Зачем: мы создаём платные ресурсы в чужом аккаунте, поэтому без кнопки удаления выпускать нельзя.

Что сделать: кнопка «Удалить стаб» ставит `job_type: 'remove'`. Воркер пересобирает workspace из сохранённого `generated_sst_config` и выполняет `sst remove --stage stub-…` с ролью пользователя. Статус `removed`.

Готово, когда: после удаления в аккаунте не остаётся ресурсов стека (проверить по CloudFormation и тегам).
