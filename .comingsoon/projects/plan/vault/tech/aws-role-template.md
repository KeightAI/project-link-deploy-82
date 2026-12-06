---
id: aws-role-template
title: CloudFormation-шаблон роли для подключения AWS
cluster: tech
gate: now
status: missing
priority: 1
requires: []
---

Зачем: деплой должен уходить в аккаунт пользователя без передачи нам его ключей.

Что сделать: шаблон quick-create с IAM-ролью.
- Trust policy на AWS-аккаунт платформы с условием `sts:ExternalId`.
- Права: набор из `CodePreviewPanel.tsx`, плюс доступ к хранилищу состояния SST (S3/SSM) и права для компонентов MVP (dynamodb, sqs, events, lambda, apigateway, s3, cloudfront).
- `MaxSessionDuration` не меньше таймаута деплоя (30 мин).

Готово, когда: по ссылке стек создаётся в чистом аккаунте, а роль ассюмится из аккаунта платформы.
