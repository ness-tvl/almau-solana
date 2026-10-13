# Неделя 8: BUILD SPRINT. Каркас Liquidity Vault

Начало сквозного проекта: DeFi-vault, который принимает токены пользователей (дальше они будут размещаться в CLMM-пуле Raydium).
На этой неделе собран **каркас**: аккаунт настроек, PDA пользователя и share-токен. Депозит и вывод появятся на неделях 9–10.

- **Сеть:** devnet, Anchor 1.2.1 + anchor-spl (Token Interface: работает и с SPL Token, и с Token-2022)
- **Underlying-токен для теста:** Ness Coin (NESS, Token-2022) из недели 7, `6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ`

## Архитектура

| Аккаунт | Seeds | Владелец / authority | Зачем |
|---|---|---|---|
| `VaultConfig` (PDA) | `["vault", underlying_mint]` | программа | настройки: admin, mints, cap, fee, pause, суммарные депозиты и доли |
| Share mint (PDA) | `["share", vault]` | mint authority = vault PDA | share-токен: доля пользователя в vault |
| Vault token account (PDA) | `["vault_tokens", vault]` | authority = vault PDA | здесь будут лежать внесённые токены |
| `UserPosition` (PDA) | `["user", vault, user]` | программа | позиция пользователя: deposited, shares |

```
 user ──deposit (нед. 9)──► vault_tokens (PDA) ──► Raydium CLMM (нед. 11–13)
   ▲                              │
   └──── share-токены ◄── share_mint (PDA, authority = vault)
```

Почему так:
- Vault на PDA от `underlying_mint` даёт ровно один vault на каждый токен, и адрес вычисляется детерминированно.
- Mint authority у share-токена — это PDA vault. Значит, выпустить доли может только программа (через `invoke_signed`), а не человек.
- Токены хранятся на token account, authority которого тоже vault PDA: вывести их можно только по правилам программы.
- `UserPosition` = один PDA на пару (vault, пользователь), как профиль на неделе 6.

## Инструкции

| Инструкция | Кто вызывает | Что делает |
|---|---|---|
| `initialize_vault(deposit_cap, fee_bps)` | admin | создаёт VaultConfig, share mint и vault token account (3 аккаунта через CPI в System + Token program) |
| `update_config(cap?, fee?, paused?)` | только admin (`has_one = admin`) | меняет лимит депозитов, комиссию (≤ 10%), паузу |
| `open_position()` | пользователь | создаёт UserPosition PDA; запрещено, если vault на паузе |
| `close_position()` | владелец позиции | закрывает пустую позицию (`shares == 0`), рента возвращается |

Ошибки: `Unauthorized`, `FeeTooHigh`, `CapBelowDeposits`, `VaultPaused`, `PositionNotEmpty`.

## Веб-интерфейс
[`app/`](app): dApp с подключением кошелька, онлайн на **https://ness-tvl.github.io/almau-solana/week8-vault/app/**. Читает vault из devnet, открывает и закрывает позицию, admin меняет настройки. Подробнее в [`app/README.md`](app/README.md).

## Запуск

```bash
anchor keys sync && anchor build && anchor deploy --provider.cluster devnet

npm init -y
npm i @anchor-lang/core@1.2.1 @solana/web3.js@1 ts-node typescript @types/node
npx ts-node client/client.ts init            # vault для NESS: cap 1 000 000, fee 0.5%
npx ts-node client/client.ts open            # позиция пользователя
npx ts-node client/client.ts config - 100 -  # admin меняет fee на 1%
npx ts-node client/client.ts hack            # не-admin пытается -> Unauthorized
npx ts-node client/client.ts show
```

## Результаты
- Program ID: `<заполнить после деплоя>`
- Vault PDA: `<…>`
- Share mint: `<…>`
- Транзакции: `<ссылки из вывода клиента>`

Логи: [`proof/logs/week8-build-deploy.txt`](../proof/logs/week8-build-deploy.txt), [`proof/logs/week8-client.txt`](../proof/logs/week8-client.txt)

## Дальше
- **Неделя 9:** `deposit`: перевод underlying в vault_tokens + mint share-токенов пропорционально `total_shares / total_deposited`.
- **Неделя 10:** `withdraw`: burn share-токенов и возврат underlying через CPI с подписью vault PDA.
- **Недели 11–13:** swap и позиция в Raydium CLMM.
