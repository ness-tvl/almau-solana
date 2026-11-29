# Неделя 10: CPI и вывод из vault

Продолжение Liquidity Vault ([неделя 8](../week8-vault) → [неделя 9](../week9-deposit)). Программа та же: `CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne` (devnet), на этой неделе в неё добавлена инструкция `withdraw`.

## Что добавлено

**`withdraw(shares)`**: пользователь сжигает share-токены и получает свою часть vault.

1. Сколько вернуть: `amount = shares × total_deposited / total_shares`. Доля стоит больше 1 NESS, поэтому пользователь получает больше, чем количество сжигаемых долей.
2. Проверка ликвидности: на `vault_tokens` должно хватать токенов (`InsufficientLiquidity`). Это понадобится, когда часть средств уйдёт в пул Raydium (недели 12–13).
3. **CPI 1: `burn`** в Token program. Share-токены сжигаются со счёта пользователя, подписывает сам пользователь.
4. **CPI 2: `transfer_checked`** в Token program. NESS переходят с `vault_tokens` пользователю. Владелец `vault_tokens` — PDA vault, у PDA нет приватного ключа, поэтому программа подписывает через `CpiContext::new_with_signer` с seeds `["vault", underlying_mint, bump]`.
5. Уменьшаются `total_deposited`, `total_shares` и `UserPosition`, программа публикует событие `WithdrawEvent`.

Порядок важен: сначала сжигаем доли, потом переводим токены. Если пользователь пытается сжечь больше долей, чем у него есть, Token program отклонит `burn`, и вся транзакция откатится.

### Что такое CPI с подписью PDA
- **Обычный CPI**: программа вызывает другую программу от имени того, кто подписал транзакцию (пользователь подписал → `burn` его долей).
- **CPI с подписью PDA (`invoke_signed`)**: программа «подписывает» за адрес, который она сама вывела из seeds. Solana проверяет, что `PDA = find_program_address(seeds, program_id)`, и только тогда считает PDA подписантом. Так vault хранит чужие токены без приватного ключа: забрать их можно только по правилам программы.

## Запуск
```bash
mkdir -p target/deploy
cp ../../week8-vault/target/deploy/week8_vault-keypair.json target/deploy/   # ключ программы (в git не попадает)
npm i
anchor build && anchor deploy --provider.cluster devnet
npx ts-node client/client.ts withdraw 48.005
npx ts-node client/client.ts show
```

## Результаты
<!-- заполняется после запуска -->
