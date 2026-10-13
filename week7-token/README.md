# Неделя 7: SPL Token-2022 + Token Extensions (Metadata)

Свой токен **Ness Coin (NESS)** на Token-2022. Метаданные хранятся прямо в mint-аккаунте через расширения **MetadataPointer** и **TokenMetadata**, Metaplex не нужен.

Скрипт [`token.ts`](token.ts):
1. Создаёт mint с метаданными (name, symbol, uri, доп. поле `course`), decimals = 9.
2. Выпускает 1000 NESS на кошелёк.
3. Переводит 100 NESS на новый адрес (`transferChecked`).
4. Читает балансы и on-chain метаданные.

**Mint:** [`6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ`](https://explorer.solana.com/address/6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ?cluster=devnet)

| Шаг | Транзакция |
|---|---|
| Создание mint + метаданные (5 инструкций) | [B5t3gQxU…](https://explorer.solana.com/tx/B5t3gQxU1iCXDZ4eboWZZRww6gKcAwiApm3cdzxzWJcKwKc9uhhcNFvvaExutW5qCMsJtKzXf7XoWeVN2dvB19M?cluster=devnet) |
| Mint 1000 NESS | [5vcX7y37…](https://explorer.solana.com/tx/5vcX7y37ggwif3WBoPyRgRU2BFQLQ61ZmaCP5KMRSymfqxbrYKxgi8nTNL7TcArBpyEdFdrJJk9n3YbH4EGccvX4?cluster=devnet) |
| Transfer 100 NESS | [5o4MUyJG…](https://explorer.solana.com/tx/5o4MUyJGTdsYbcfDxAU2M5A9mPUgNMnEDaQNxTXwj8taJSpvS8GmtQYRUzD4qvjzSVhLRkPQCYW3aWLyU7LhP6sw?cluster=devnet) |

Итог: отправитель 900 NESS, получатель 100 NESS. Метаданные читаются из сети: `Ness Coin / NESS / course = AlmaU Solana Week 7`.  
Лог: [`proof/logs/week7-token.txt`](../proof/logs/week7-token.txt)

## Запуск
```bash
npm i
npx ts-node token.ts
spl-token display <MINT> --program-2022   # проверка через CLI
```
