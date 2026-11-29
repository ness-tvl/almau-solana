# Неделя 12: swap из vault через Raydium CLMM

Задание: обменять токены из vault через CLMM-пул Raydium с ограничением на минимальную сумму получения (slippage).

Программа та же: `CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne`. Пул из [недели 11](../week11-raydium-pool): NESS/USDN `FXtAmHut…X7T`.

## Архитектура стратегии

```
 пользователи ──deposit/withdraw──► vault_tokens (PDA vault, «ликвидная» часть)
                                        │  allocate ▲ recall
                                        ▼           │
                     authority PDA ──владеет──► NESS-счёт и USDN-счёт стратегии
                                        │
                                        └── swap (CPI → Raydium swap_v2, подпись authority) ──► пул NESS/USDN
```

| Новое | Seeds | Зачем |
|---|---|---|
| `Strategy` (PDA) | `["strategy", vault]` | какой пул используется, его хранилища и оракул (проверяются при каждом вызове), счётчики |
| `authority` (PDA без данных) | `["authority", vault]` | владелец токен-счетов стратегии; на неделе 13 он же владелец позиции в пуле |

### Инструкции (только admin vault)

| Инструкция | Что делает |
|---|---|
| `init_strategy` | Проверяет, что аккаунт — пул Raydium CLMM (владелец программы, дискриминатор) и что в нём торгуется underlying-токен vault. Сохраняет адреса пула и создаёт счета authority для обоих токенов |
| `allocate(amount)` | Переводит NESS из `vault_tokens` в стратегию (подпись PDA vault) |
| `recall(amount)` | Возвращает NESS из стратегии в `vault_tokens` (подпись PDA authority), чтобы пользователи могли выводить средства |
| `swap(amount_in, min_amount_out, input_is_0)` | **CPI в Raydium `swap_v2`** со счетов стратегии; подписывает authority PDA через `invoke_signed` |

### Защита от проскальзывания — дважды
1. `min_amount_out` передаётся в Raydium как `other_amount_threshold`: если пул отдаёт меньше, Raydium отклоняет обмен (`TooLittleOutputReceived`).
2. После CPI программа vault сама перечитывает свой счёт получения и сравнивает реальный прирост с `min_amount_out` (`SlippageExceeded`). Это страховка на случай, если внешняя программа поведёт себя не так, как ожидается.

Клиент считает `min_amount_out` из спот-цены пула минус комиссия и допуск (по умолчанию 3%).

### Что проверяет программа перед CPI
- Вызывает только admin (`has_one = admin`), иначе `Unauthorized`.
- Программа, пул, конфиг, хранилища пула, оракул и mint-ы должны совпадать с теми, что записаны в `Strategy`. Подсунуть другой пул нельзя.
- Счета стратегии принадлежат authority PDA, их адреса тоже сверяются со `Strategy`.

### Ограничение MVP
`total_deposited` — балансовая стоимость в NESS. Результат обменов (прибыль или убыток) на цену доли пока не влияет. Вывести пользователи могут только «ликвидную» часть, поэтому перед крупными выводами admin делает `recall`.

## Исправлено
Ошибка при попытке сжечь больше долей, чем существует, теперь называется `InsufficientShares` (на неделе 10 она отображалась как `MathOverflow`).

## Тесты
[`test/test-strategy.ts`](test/test-strategy.ts): программа этой недели и **настоящий Raydium CLMM** (собран из исходников) в LiteSVM. Сценарий: депозит → `init` → `allocate 60` → swap NESS→USDN и USDN→NESS → swap с допуском 0.1% отклонён → swap от чужого кошелька отклонён (`Unauthorized`) → `recall 30` → пользователь выводит средства.

## Запуск в devnet
```bash
mkdir -p target/deploy
cp ../../week8-vault/target/deploy/week8_vault-keypair.json target/deploy/
npm i
anchor build && anchor deploy --provider.cluster devnet

npx ts-node strategy.ts init
npx ts-node strategy.ts allocate 60
npx ts-node strategy.ts swap 20 NESS
npx ts-node strategy.ts swap 4 USDN
npx ts-node strategy.ts swap 20 NESS 0.1    # должен быть отклонён
npx ts-node strategy.ts recall 30
npx ts-node strategy.ts show
```

## Результаты
<!-- заполняется после запуска -->
