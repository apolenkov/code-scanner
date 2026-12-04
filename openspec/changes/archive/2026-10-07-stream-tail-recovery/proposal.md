# Причина

Terminal-сканы теряют undispatched manifest-хвосты. Добавленный поток отвергается исходным detector list; completed single-stream runs не восстанавливаются из-за различия full/stream fingerprint.

## Изменение

Недостающие manifest-пути остаются хвостами после остановки. Последний точный stream run, включая completed, владеет повтором. После проверки исходных входов восстановление использует раздельные full/stream fingerprint-контексты (ADR 0024), сохраняя строгие provenance guards.
