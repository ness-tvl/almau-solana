# AlmaU Solana: недели 1–8

Практические задания курса «ИТ-стартап. Итоговый проект 1» (AlmaU, Web3 / Solana).
Всё развёрнуто и проверено в **Solana devnet**.

- **Стек:** Rust, Solana CLI, `solana-program 5.1`, Anchor 1.2.1, anchor-spl, TypeScript (`@solana/web3.js`, `@anchor-lang/core`, `@solana/spl-token`), Token-2022.
- **Кошелёк (fee payer / authority):** `3YTdTiXjtaU92jmA3YSNwdtaEx9GzbwNuNgTegoNAhmA`

## Содержание

| Неделя | Тема | Папка | Главный результат (devnet) |
|---|---|---|---|
| 1 | Вход в Web3: первая транзакция | [`week1-first-transaction`](week1-first-transaction) | перевод 0.1 SOL: [2wnjwSnu…](https://explorer.solana.com/tx/2wnjwSnuEPE7Tdji3xEsue4VwWAe6QNt3QBzLq54Y24mpMqyaTTLfztev99NryMXXPwVoqXutFrUJcdJJbiHsry6?cluster=devnet) |
| 2 | Как работает Solana: Transaction Detective | [`week2-transaction-detective`](week2-transaction-detective) | разбор 6 реальных транзакций: accounts, instructions, programs, CPI |
| 3 | Rust для Solana-разработчика | [`week3-rust-cli`](week3-rust-cli) | CLI «Mini Solana Ledger» + 6 unit-тестов |
| 4 | Первая Solana Program | [`week4-solana-program`](week4-solana-program) | [`EkHMDik3…nERH`](https://explorer.solana.com/address/EkHMDik3nhk8WDE4GXRBR9xsC57rBPW7JCxj3TZsnERH?cluster=devnet) |
| 5 | Anchor: Counter + client | [`week5-counter`](week5-counter) | [`Ahb8ixuU…aXqw`](https://explorer.solana.com/address/Ahb8ixuUdBVmNZDc8hpbwcxRrro2Jmj9cFgMKAkzaXqw?cluster=devnet), count 0→1→2→1 |
| 6 | Accounts, PDA: on-chain профиль | [`week6-profile`](week6-profile) | [`T5HVprUq…NKz`](https://explorer.solana.com/address/T5HVprUq7anMnSP3QuX1jJakU3mmVd4g472YD5DkNKz?cluster=devnet), create / update / delete |
| 7 | SPL Token-2022 + Metadata | [`week7-token`](week7-token) | токен **Ness Coin (NESS)** [`6YFZpZNu…jEyZ`](https://explorer.solana.com/address/6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ?cluster=devnet) |
| 8 | BUILD SPRINT: каркас Liquidity Vault | [`week8-vault`](week8-vault) | [`CrnPgu9b…Bvne`](https://explorer.solana.com/address/CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne?cluster=devnet): VaultConfig, share mint, UserPosition + [веб-интерфейс](https://ness-tvl.github.io/almau-solana/week8-vault/app/) |

## Сайт vault (неделя 8)

**https://ness-tvl.github.io/almau-solana/week8-vault/app/**: подключение кошелька Phantom, состояние vault из devnet, открытие и закрытие позиции, админ-настройки. Исходник и описание: [`week8-vault/app`](week8-vault/app).

## Доказательства, что всё работает

1. **Проверка в сети:** [`proof/verify.ts`](proof/verify.ts) обращается к devnet и проверяет, что все 4 программы задеплоены и исполняемы, все аккаунты (счётчик, токен с метаданными, vault, share mint, позиция) существуют с правильным владельцем и данными, а все 16 транзакций подтверждены без ошибок. Результат последнего запуска: [`proof/verify-output.txt`](proof/verify-output.txt).
   ```bash
   cd proof && npm i && npx ts-node verify.ts | tee verify-output.txt
   ```
2. **Логи терминала** каждой недели: [`proof/logs/`](proof/logs) (сборка, деплой, вывод клиентов; seed-фразы вырезаны).
3. **Ссылки на Solana Explorer** в README каждой недели: любой может открыть их и проверить.

## Как запустить

Окружение: WSL (Ubuntu), Rust, Solana CLI (devnet), Node 22 (nvm), Anchor 1.2.1 (`avm install 1.2.1`).

```bash
solana config set --url devnet --keypair ~/.config/solana/week4.json

# Нативная программа (неделя 4)
cd week4-solana-program && cargo build-sbf && solana program deploy target/deploy/week4_solana_program.so

# Anchor-программы (недели 5, 6, 8)
cd week5-counter && anchor keys sync && anchor build && anchor deploy --provider.cluster devnet
npm i && npx ts-node client/client.ts

# Только клиент (недели 2, 7)
cd week7-token && npm i && npx ts-node token.ts

# Rust CLI (неделя 3)
cd week3-rust-cli && cargo test && cargo run
```

При `anchor keys sync` на новой машине будет сгенерирован новый Program ID: ключи программ (`target/deploy/*-keypair.json`) в репозиторий не включены намеренно.
