# Сравнение потока `oss` с голыми gitleaks и trufflehog

Замер от 2026-12-06 на корпусе `recall-v1`. Он отвечает на вопрос, что поток `oss` добавляет к инструментам, на которых построен. Любой читатель получает те же числа одной командой.

## Как повторить

```text
pnpm --filter @codescan/e2e recall:compare
```

Нужны `gitleaks` и `trufflehog` в `PATH`. В CI замер не входит (как `recall:live`). Команда собирает корпус с seed `recall-v1`, читает его четыре раза, печатает таблицы ниже и проверяет две вещи: числа второго прогона равны числам первого, а строки таблицы по `credential-secret` совпадают с этой страницей. Время работы в проверку не входит. Измерено на macOS (Apple Silicon) с gitleaks 8.30.1 и trufflehog 3.100.1.

## Условия замера

- Все четыре запуска читают одно дерево файлов корпуса. Каталог `.git` исключен у trufflehog, потому что gitleaks `dir` его не читает.
- Голые инструменты запущены с настройками по умолчанию, без файла конфигурации. trufflehog работает с `--no-verification`: проверок токенов по сети нет.
- Второй запуск gitleaks идет с `--max-archive-depth 3`, чтобы разница на архивах не объяснялась одним забытым флагом.
- Метки и правило сопоставления те же, что в остальных замерах корпуса (путь метки, вид, пересечение строк). Голые инструменты не знают видов, их находки считаются находками `credential-secret`. Файл внутри архива, который gitleaks называет `архив.zip!файл`, засчитывается за сам архив: метка стоит на нем.
- Поток `oss` запущен так же, как в офлайн-гейте `recall-oss.test.ts`: gitleaks с правилами по умолчанию и корпоративными правилами на подготовленной копии файлов, плюс пул разбора ФИО.

## Вывод команды

```text
corpus recall-v1: 119 positive labels, 30 hard-negatives, 25 clean files
versions: gitleaks 8.30.1, trufflehog 3.100.1

### Kind credential-secret

| run | TP | FN | FP | recall | precision | FP in clean files | no line | seconds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| gitleaks 8.30.1, defaults | 31 | 12 | 0 | 0.7209 | 1 | 0 | 0 | 0.221 |
| gitleaks 8.30.1, archives unpacked (depth 3) | 32 | 11 | 0 | 0.7442 | 1 | 0 | 0 | 0.229 |
| trufflehog 3.100.1, no verification | 18 | 25 | 0 | 0.4186 | 1 | 0 | 0 | 0.544 |
| Code Scanner oss stream | 34 | 9 | 0 | 0.7907 | 1 | 0 | 0 | 0.695 |

### Other kinds (only the oss stream looks for them)

| kind | TP | FN | FP | recall | precision | found / expected from oss |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| confidentiality-marker | 14 | 0 | 1 | 1 | 0.9333 | 14 / 14 |
| corporate-sensitive | 0 | 12 | 0 | 0 | - | - |
| internal-domain | 12 | 0 | 0 | 1 | 1 | 12 / 12 |
| person-name | 20 | 4 | 6 | 0.8333 | 0.7692 | 20 / 20 |
| personal-data | 0 | 14 | 0 | 0 | - | - |

### Cases of kind credential-secret where the runs differ

- gitleaks 8.30.1, defaults: found only by oss: axis-archive-docx.0, axis-archive-zip.0, axis-binary.0; found only by this run: none
- gitleaks 8.30.1, archives unpacked (depth 3): found only by oss: axis-archive-docx.0, axis-binary.0; found only by this run: none
- trufflehog 3.100.1, no verification: found only by oss: axis-archive-docx.0, axis-archive-zip.0, axis-binary-neutral.0, axis-binary.0, axis-large-log.0, axis-long-config.0, axis-tail-secret.0, axis-windowed.1, cred-app-json.1, cred-app-properties.1, cred-auth-ts.0, cred-auth-ts.1, cred-billing-py.1, cred-bootstrap-sh.0, cred-deploy-env.0, cred-keys-md.0, cred-main-tf.0, cred-service-yaml.0, cred-session-env.0, cred-signing-ts.0, cred-tls-yaml.0; found only by this run: cred-connect-py.0, cred-connect-py.1, cred-db-properties.0, cred-fetch-sh.0, cred-runbook-md.1

 ❯ src/recall/recall-compare.test.ts (3 tests | 1 failed) 3989ms
   ❯ recall corpus — comparison with bare scanners (3)
     × matches the numbers on the evidence page 1ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/recall/recall-compare.test.ts > recall corpus — comparison with bare scanners > matches the numbers on the evidence page
Error: ENOENT: no such file or directory, open '/private/var/folders/zh/xvb2b62x5yx_jmr4pcrn258w0000gn/T/cs-demo.bBZI8u/cs-cmp.cD9sks/w/docs/evidence/scanner-comparison.md'
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
```

Колонка `found / expected from oss` во второй таблице показывает, сколько находок корпус требует именно от потока `oss`. Прочерк значит, что вид ожидается не от него.

## Что из этого следует

- **Секреты.** Поток `oss` нашел 34 из 43 секретов (полнота 0,79), gitleaks по умолчанию 31 (0,72), gitleaks с распаковкой архивов 32 (0,74), trufflehog 18 (0,42). Ложных срабатываний по секретам нет ни у одного запуска.
- **Откуда три лишних случая у `oss`.** Это `axis-archive-zip.0`, `axis-archive-docx.0` и `axis-binary.0`: архивы и двоичный файл. gitleaks выбирает распаковщик по имени файла и пропускает часть расширений. Поток запускает его на копии, где `.docx`, `.xlsx` и `.jar` названы `.zip`, а `.bin` и похожие файлы названы как текст (`packages/detectors/src/oss/gitleaks-stage-names.ts`). Флаг `--max-archive-depth 3` закрывает только zip: docx и двоичный файл остаются пропущенными. Секрета, который нашел бы gitleaks, а `oss` пропустил, на этом корпусе нет.
- **Где trufflehog лучше.** По полноте trufflehog слабее, но находит пять случаев, которых нет у `oss`: `cred-connect-py.0`, `cred-connect-py.1`, `cred-db-properties.0`, `cred-fetch-sh.0` и `cred-runbook-md.1`. В `packages/e2e/src/recall/oss-baseline.json` все пять записаны как ненайденные: это известные пропуски потока, а не новая находка.
- **Остальные виды.** Голые инструменты их не ищут. Поток `oss` находит все внутренние домены (12 из 12), все маркеры конфиденциальности (14 из 14) и 20 из 20 ФИО, которые корпус от него требует. Цена: шесть ложных срабатываний по ФИО (точность 0,77) и одно по маркеру. Виды `personal-data` и `corporate-sensitive` ожидаются от потока Pi, у `oss` по ним ноль находок по замыслу (замер Pi: [recall-pi.md](recall-pi.md)).
- **Время.** Один прогон на 128 файлах и около 2 МБ занял 0,2 с у gitleaks, 0,6 с у trufflehog и 0,7 с у потока `oss`. Это не вывод о масштабе, а справка: один прогон на одной машине.

## Ограничения

- Корпус синтетический, секретов в нем 43. Разница в три случая не статистика, а перечень причин, по которым результаты различаются.
- Корпус и поток `oss` написал один автор. Оси корпуса (архивы, кодировки, двоичные файлы) выбраны под то, что поток умеет проверять. Независимого корпуса нет, на реальных репозиториях замер не проводился.
- Голые инструменты запущены с настройками по умолчанию. Свои правила gitleaks или выбор детекторов trufflehog могли бы закрыть часть разницы.
- Версии зафиксированы. Другие версии инструментов дадут другие числа, поэтому команда печатает версии и сверяет строки с этой страницей.
- Поток Pi (языковая модель) в замер не входит.
