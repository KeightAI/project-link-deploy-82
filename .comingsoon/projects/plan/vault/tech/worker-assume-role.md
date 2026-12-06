---
id: worker-assume-role
title: Воркер деплоит в AWS пользователя через AssumeRole
cluster: tech
gate: now
status: missing
priority: 1
requires: [aws-verify-job]
---

Зачем: сейчас `sst deploy` идёт с глобальными `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` из Fly secrets, то есть в наш собственный аккаунт.

Что сделать:
- Перед `sst install`/`deploy`/`remove` воркер берёт `aws_connection_id` задания, делает AssumeRole и передаёт временные креды только в env дочернего процесса SST.
- Глобальные ключи из env процесса SST убрать; IAM-пользователя платформы урезать до `sts:AssumeRole`.
- `deploy-project` и запуск стаба принимают `aws_connection_id`, проверяют владельца и статус `verified`, иначе возвращают 400.

Готово, когда: деплой создаёт ресурсы в аккаунте пользователя, а без подключения деплой отклоняется.

https://github.com/apple-blossom/sst-playground
