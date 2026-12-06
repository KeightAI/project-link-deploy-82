---
id: quality-rerun
title: Повторный замер качества и приёмка
cluster: tech
gate: now
status: missing
priority: 1
requires: [prompt-unify, prompt-catalog-fixes, validation-hardening, stub-generation-mode]
---

Что сделать: прогнать eval-набор из [[first-step]] на финальных промптах и сравнить с базой.

Ориентир (уточнить после базового замера): не меньше 90% сценариев проходят после ретраев, pass@1 не меньше 70%, ноль v2-паттернов.

Готово, когда: цифры записаны в заметки и цели достигнуты.
