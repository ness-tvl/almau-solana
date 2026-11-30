# Неделя 13: позиция vault в CLMM-пуле

Задание: открыть позицию из vault в ценовом диапазоне, собрать комиссии, закрыть позицию и переставить её при выходе цены из диапазона.

Программа та же: `CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne`. Пул из [недели 11](../week11-raydium-pool), стратегия из [недели 12](../week12-vault-swap).

## Как устроено

Позиция в Raydium CLMM — это NFT (Token-2022) плюс аккаунт `PersonalPositionState`. Владелец NFT распоряжается ликвидностью. У vault владелец — **authority PDA** `["authority", vault]`: приватного ключа у него нет, поэтому управлять позицией можно только через программу vault и только от имени admin.

Почему отдельный authority, а не сам VaultConfig PDA: Raydium при открытии позиции списывает с плательщика rent (NFT, аккаунт позиции, tick arrays) через System Program. Так можно списывать только с аккаунта без данных, которым владеет System Program, а VaultConfig хранит данные программы. Поэтому authority — PDA без данных, и перед открытием на него переводится немного SOL (`fund`).

### Новые инструкции (только admin)

| Инструкция | CPI в Raydium | Что делает |
|---|---|---|
| `clmm_open_position(tick_lower, tick_upper, …, amount_0_max, amount_1_max, base_0)` | `open_position_with_token22_nft` | открывает позицию в диапазоне `[tick_lower, tick_upper)` из токенов стратегии. Ликвидность Raydium считает по базовому токену, второй ограничен сверху `amount_max`. NFT получает authority PDA |
| `clmm_collect_fees()` | `decrease_liquidity_v2` с ликвидностью 0 | забирает накопленные комиссии на счета стратегии |
| `clmm_close_position(amount_0_min, amount_1_min, rebalance)` | `decrease_liquidity_v2` + `close_position` | выводит всю ликвидность с минимальными суммами (защита от проскальзывания), сжигает NFT, rent возвращается authority |

В `Strategy` хранится текущая позиция (NFT, тики, ликвидность) и счётчик ребалансировок. Программа не даст открыть вторую позицию (`PositionAlreadyOpen`) и не примет чужой NFT (`InvalidPosition`).

### Ребалансировка (`position.ts rebalance`)
1. Скрипт читает текущий тик пула. Если цена внутри диапазона, ничего не делает.
2. Если цена вышла из диапазона, позиция целиком лежит в одном токене и не зарабатывает:
   - `clmm_close_position(rebalance = true)`;
   - балансирующий swap через vault (неделя 12): половина лишнего токена меняется на второй;
   - `clmm_open_position` в новом диапазоне ±w% вокруг текущей цены.

## Тесты
[`test/test-position.ts`](test/test-position.ts): программа этой недели + **настоящий Raydium CLMM** в LiteSVM. Сценарий:
1. стратегия получает оба токена, позиция ±10% открыта;
2. сторонние обмены в пуле → `collect` забирает комиссии;
3. `rebalance` внутри диапазона ничего не делает;
4. крупная продажа выталкивает цену из диапазона → `rebalance` закрывает, балансирует и открывает новую позицию;
5. `close`, `recall`;
6. открытие позиции чужим кошельком отклонено (`Unauthorized`).

## Запуск в devnet
```bash
mkdir -p target/deploy
cp ../../week8-vault/target/deploy/week8_vault-keypair.json target/deploy/
npm i
anchor build && anchor deploy --provider.cluster devnet

npx ts-node strategy.ts allocate 40          # ещё NESS в стратегию
npx ts-node strategy.ts swap 30 NESS 5       # чтобы были оба токена
npx ts-node position.ts fund 1               # SOL для rent аккаунтов Raydium
npx ts-node position.ts open 10              # позиция ±10% вокруг цены
# сторонние обмены (из папки недели 11) → комиссии
npx ts-node position.ts collect
# крупная продажа выталкивает цену из диапазона
npx ts-node position.ts show                 # OUT OF RANGE
npx ts-node position.ts rebalance 10
npx ts-node position.ts show
```

## Результаты
<!-- заполняется после запуска -->
