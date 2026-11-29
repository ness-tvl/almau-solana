# Неделя 9: Vault — депозит и share-токены

Продолжение Liquidity Vault из [недели 8](../week8-vault). Программа та же: `CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne` (devnet), на этой неделе она обновлена новой инструкцией `deposit`.

## Что добавлено

**`deposit(amount)`**: пользователь вносит underlying-токен (NESS) и получает share-токены — свою долю в vault.

1. Проверки: vault не на паузе, сумма > 0, депозит не превышает `deposit_cap`.
2. Комиссия: `fee = amount × fee_bps / 10 000` (сейчас 1%).
3. Сколько долей выпустить:
   - первый депозит: `shares = amount − fee` (1 доля = 1 NESS);
   - дальше: `shares = (amount − fee) × total_shares / total_deposited`.
4. `transfer_checked`: NESS переходят с кошелька пользователя на `vault_tokens` (PDA vault), подписывает пользователь.
5. `mint_to`: share-токены выпускаются пользователю. Mint authority у share-токена — PDA vault, поэтому подписывает программа через seeds `["vault", mint, bump]`.
6. Обновляются `total_deposited`, `total_shares` и `UserPosition`, программа публикует событие `DepositEvent`.

Счёт пользователя для share-токенов (ATA) и `UserPosition` создаются автоматически (`init_if_needed`), отдельный `open` больше не нужен.

**Почему растёт цена доли.** Комиссия остаётся в vault: `total_deposited` растёт на всю сумму, а доли выпускаются только на `amount − fee`. Цена доли `total_deposited / total_shares` становится больше 1, и это доход всех держателей долей.

## Запуск
```bash
cp ../../week8-vault/target/deploy/week8_vault-keypair.json target/deploy/   # ключ программы (в git не попадает)
npm i
anchor build && anchor deploy --provider.cluster devnet   # обновление существующей программы
npx ts-node client/client.ts deposit 100
npx ts-node client/client.ts show
```

## Результаты (devnet)

Обновление программы: [H1Aj34kn…](https://explorer.solana.com/tx/H1Aj34knS6UpuEVy1RzRXHPCHqGSJDMMfrEGza3ugsnC6u4D4V2eqKFCCKzQTRxbMvdr1rdNGdzqdat9atB97hS?cluster=devnet) (программа автоматически расширена с 218 152 до 280 240 байт).

| Действие | Кошелёк NESS | Мои доли | В vault | Всего долей | Цена доли | Транзакция |
|---|---|---|---|---|---|---|
| до | 900 | 0 | 0 | 0 | — | |
| `deposit 100` | 800 | 99 | 100 | 99 | 1.0101 | [4ozfpFRn…](https://explorer.solana.com/tx/4ozfpFRnhe8kDLz6GQA2AXsMZmd6q76zcThvLq8LkaowVsPUzu8vxv4XtAovtQhuF6wG4FwkEeqvURyeqWGbuXc3?cluster=devnet) |
| `deposit 50` | 750 | 148.005 | 150 | 148.005 | 1.0135 | [2h2Ahcx8…](https://explorer.solana.com/tx/2h2Ahcx8GRT1exAhmbTgNEjwQ1sQQgRAyeiqGQoJPRaCwfhwKowwJnXUypRzgFeqwHNKRNMwAEtHHqpKzc3cQZFG?cluster=devnet) |

Проверка расчёта второго депозита: `(50 − 0.5) × 99 / 100 = 49.005` долей. Это меньше 49.5, потому что после первого депозита доля уже стоила 100 / 99 = 1.0101 NESS.

- Share-токен: [`B9Vc8zsg…Yr7Y`](https://explorer.solana.com/address/B9Vc8zsgMUZoMvHAmWXw6ZGGh2hLiFjLzSzXPE3AYr7Y?cluster=devnet), supply 148.005, mint authority = vault PDA `29twcb9Q…`
- Лог: [`proof/logs/week9-deposit.txt`](../proof/logs/week9-deposit.txt)
