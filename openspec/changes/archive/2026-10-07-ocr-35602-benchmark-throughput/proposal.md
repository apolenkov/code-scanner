# Валидация throughput concurrency

## Why

Нулевая либо нечисловая concurrency создавала ноль workers, но записывала planned calls как выполненное измерение. OCR D35602-22-2, TASK-356.02.18.

## What Changes

CLI принимает только positive safe integer concurrency и отклоняет ошибку до создания corpus и записи evidence.

## Impact

Только локальный throughput CLI. Настоящие subprocess регрессии с --rounds0 обходятся без модельных вызовов и проверяют exit, stderr и отсутствие output каталога.
