# Неделя 2: Transaction Detective. Как на самом деле работает Solana

Разобраны 6 реальных транзакций devnet, сделанных мной в рамках курса. Данные получены через RPC (`getParsedTransaction`) скриптом [`inspect.ts`](inspect.ts), полный отчёт в `detective.json`.

```bash
npm i @solana/web3.js@1 typescript ts-node @types/node
npx ts-node inspect.ts            # 6 транзакций из курса
npx ts-node inspect.ts <SIG> ...  # любые другие
```

Лог запуска: [`proof/logs/week2-detective.txt`](../proof/logs/week2-detective.txt)

Мой кошелёк (fee payer во всех транзакциях): `3YTdTiXjtaU92jmA3YSNwdtaEx9GzbwNuNgTegoNAhmA`.

---

## Транзакция 1. Перевод SOL (System Program)
[Explorer](https://explorer.solana.com/tx/2wnjwSnuEPE7Tdji3xEsue4VwWAe6QNt3QBzLq54Y24mpMqyaTTLfztev99NryMXXPwVoqXutFrUJcdJJbiHsry6?cluster=devnet) · fee 5 000 · CU 150

| # | Account | Флаги | Роль |
|---|---|---|---|
| 0 | мой кошелёк | signer, writable | fee payer и отправитель: −0.100005 SOL |
| 1 | `8y8M…1Vrw` | writable | получатель: 0 → 0.1 SOL (аккаунт создан этим переводом) |
| 2 | System Program `1111…1111` | readonly | исполняемая программа |

**Instructions:** `System Program :: transfer(100 000 000 lamports)`.  
**Programs:** System Program.

## Транзакция 2. Вызов собственной нативной программы (неделя 4)
[Explorer](https://explorer.solana.com/tx/3Hyvyn3kFLrJMqWpWAXe6gbqAVGeZMeQDC64HntA9BiHBtnf81Sw3f8xqb1iPQzyKL4Khx7sNNNFqfBDDJyAQiXL?cluster=devnet) · fee 5 000 · CU 5 294

| # | Account | Флаги | Роль |
|---|---|---|---|
| 0 | мой кошелёк | signer, writable | fee payer; передан в программу как «caller» |
| 1 | `EkHM…nERH` (моя программа) | readonly | исполняемая программа |

**Instruction data:** `"AlmaU week 4"` в UTF-8 (base58 `2EcC1Mw5KDDEtXFhm`). Нативная программа сама решает, как разбирать байты.  
**Logs:** `Hello from AlmaU Solana Week 4!`, `Accounts passed: 1`, `Caller: 3YTd… (signer: true)`.  
**Вывод:** программа ничего не записывает (writable-аккаунтов кроме payer нет), баланс меняется только на комиссию. Программа в Solana stateless: код хранится в одном аккаунте, а данные в других.

## Транзакция 3. Anchor `increment` (неделя 5)
[Explorer](https://explorer.solana.com/tx/433ELcpd2VxQMfhn36NM5HqTpydBueN3t4zrvBEcrbdgZSwFLDJfzn4ivjZSN6EeNFC6AyjQ118Z1Bh2ijmcxiEC?cluster=devnet) · fee 5 000 · CU 2 143

| # | Account | Флаги | Роль |
|---|---|---|---|
| 0 | мой кошелёк | signer, writable | fee payer + `authority` (проверка `has_one = authority`) |
| 1 | `Cizm…wMBt` (Counter) | writable | аккаунт с данными: в нём меняется поле `count` |
| 2 | `Ahb8…aXqw` (Counter program) | readonly | исполняемая программа |

**Instruction data:** `2rQrcNHL3Vi`, это 8 байт **Anchor discriminator** (первые 8 байт `sha256("global:increment")`). По ним Anchor понимает, какую функцию вызвать.  
**Logs:** `Instruction: Increment`, `Counter incremented: 1`.  
**Вывод:** аккаунт writable, но его баланс в лампортах не изменился (894 080 до и после): writable означает «могут измениться данные или баланс», а не обязательно лампорты.

## Транзакция 4. Создание профиля на PDA (неделя 6)
[Explorer](https://explorer.solana.com/tx/4zc1JyvxKjCAkU7qvSKjhq8cho9Ey2etCHWUi6oYoqTcz3jFXAbLJpFJs4uhdpzQKqwxrLTCajPZZTApcqz3J6sT?cluster=devnet) · fee 5 000 · CU 14 154

| # | Account | Флаги | Роль |
|---|---|---|---|
| 0 | мой кошелёк | signer, writable | fee payer + плательщик ренты |
| 1 | `GFVt…xGQyz` (PDA профиля) | writable, **не signer** | создаваемый аккаунт: seeds `["profile", wallet]` |
| 2 | System Program | readonly | вызывается программой через CPI |
| 3 | `T5HV…NKz` (Profile program) | readonly | исполняемая программа |

**Instructions:**
- `#0` Profile program `create_profile("ness", "AlmaU student, building on Solana")`
  - ↳ **inner instruction (CPI)**: `System Program :: createAccount` (space = 297 байт, lamports = 2 159 000, owner = Profile program)

**Логи** показывают вложенность: `Program 1111… invoke [2]`, где `[2]` означает глубину вызова (CPI).  
**Вывод:**
- У PDA нет приватного ключа, поэтому снаружи он не подписывает. Подпись «за него» делает программа через `invoke_signed` с seeds и bump.
- 297 байт = 8 (discriminator) + 32 (owner) + 4+32 (username) + 4+200 (bio) + 8 + 8 (timestamps) + 1 (bump).
- Рента 0.002159 SOL ушла с моего кошелька на PDA и вернулась при `delete_profile` (`close = user`).

## Транзакция 5. Создание токена Token-2022 с метаданными (неделя 7)
[Explorer](https://explorer.solana.com/tx/B5t3gQxU1iCXDZ4eboWZZRww6gKcAwiApm3cdzxzWJcKwKc9uhhcNFvvaExutW5qCMsJtKzXf7XoWeVN2dvB19M?cluster=devnet) · **fee 10 000** · CU 14 519

| # | Account | Флаги | Роль |
|---|---|---|---|
| 0 | мой кошелёк | signer, writable | fee payer, mint authority, update authority |
| 1 | `6YFZ…jEyZ` (mint NESS) | **signer**, writable | новый mint-аккаунт; подписывает, т.к. создаётся с новым keypair |
| 2 | System Program | readonly | создаёт аккаунт |
| 3 | Sysvar Rent | readonly | нужен `initializeMint` для проверки ренты |
| 4 | Token-2022 Program | readonly | программа токенов |

**Instructions (5 в одной атомарной транзакции):**
1. `System :: createAccount` (234 байта, 3 027 680 lamports, owner = Token-2022)
2. `Token-2022 :: initializeMetadataPointer` (метаданные хранятся в самом mint)
3. `Token-2022 :: initializeMint` (decimals 9, mint authority = мой кошелёк)
4. `Token-2022 :: initializeTokenMetadata` (name `Ness Coin`, symbol `NESS`, uri)
5. `Token-2022 :: updateTokenMetadataField` (`course = AlmaU Solana Week 7`)

**Вывод:**
- Две подписи дают комиссию 2 × 5 000 = **10 000 lamports**: комиссия считается по числу подписей.
- Несколько инструкций в одной транзакции выполняются атомарно: либо все, либо ни одна.

## Транзакция 6. Перевод токена `transferChecked` (неделя 7)
[Explorer](https://explorer.solana.com/tx/5o4MUyJGTdsYbcfDxAU2M5A9mPUgNMnEDaQNxTXwj8taJSpvS8GmtQYRUzD4qvjzSVhLRkPQCYW3aWLyU7LhP6sw?cluster=devnet) · fee 5 000 · CU 2 976

| # | Account | Флаги | Роль |
|---|---|---|---|
| 0 | мой кошелёк | signer, writable | fee payer + authority (владелец токенов) |
| 1 | `9B7F…R2P` | writable | token account получателя (owner `5idV…DZb`): 0 → 100 NESS |
| 2 | `9V22…kXPB` | writable | мой token account (ATA): 1000 → 900 NESS |
| 3 | `6YFZ…jEyZ` (mint) | readonly | читается для проверки decimals |
| 4 | Token-2022 Program | readonly | программа токенов |

**Instruction:** `Token-2022 :: transferChecked` (amount `100000000000` raw = 100 NESS при decimals 9).  
**Вывод:**
- Токены лежат не в кошельке, а в отдельных **token accounts**. SOL-балансы этих аккаунтов (1 513 840 lamports) не изменились, поменялись только поля в их данных (`preTokenBalances` → `postTokenBalances`).
- «Checked» значит, что программа сверяет переданные decimals с mint, это защита от ошибки в сумме.

---

## Общие закономерности

| Наблюдение | Где видно |
|---|---|
| Аккаунт `[0]` всегда fee payer, он signer и writable | все 6 |
| Комиссия = 5 000 lamports × число подписей | 5 000 в транзакциях 1–4 и 6, 10 000 в транзакции 5 (2 подписи) |
| Программы всегда readonly (executable) | все 6 |
| Writable = аккаунт, данные или баланс которого меняются | Counter, PDA, token accounts |
| CPI видна как inner instruction и `invoke [2]` в логах | транзакция 4 |
| PDA не подписывает снаружи, за него подписывает программа | транзакция 4 |
| Новый аккаунт с обычным keypair должен подписать своё создание | mint в транзакции 5 |
| Рента пропорциональна размеру данных | PDA 297 байт = 0.002159 SOL, mint 234 байта = 0.003028 SOL |
| Токены хранятся в token accounts, а не в кошельке | транзакция 6 |
