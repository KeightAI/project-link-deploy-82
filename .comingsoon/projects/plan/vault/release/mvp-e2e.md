---
id: mvp-e2e
title: Сквозной прогон MVP на чистом AWS-аккаунте
cluster: release
gate: now
status: missing
priority: 1
requires: [aws-connect-ui, stub-ui, stub-teardown, deploy-outputs, quality-rerun]
---

Что сделать: на чистом тестовом AWS-аккаунте пройти весь путь: подключить AWS → описать «API + Lambda + S3-бакет» → сгенерировать стабовый конфиг → развернуть → URL API отвечает 200 → удалить стаб → в аккаунте пусто.

Готово, когда: сценарий проходит дважды подряд без ручных правок.
