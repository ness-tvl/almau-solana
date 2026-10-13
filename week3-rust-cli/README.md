# Неделя 3: Rust для Solana-разработчика. Mini Solana Ledger

CLI-программа на Rust, которая моделирует аккаунты, лампорты, airdrop и переводы с комиссией.

```bash
cargo test   # 6 unit-тестов
cargo run
```

Логи: [`proof/logs/week3-cargo-test.txt`](../proof/logs/week3-cargo-test.txt), [`proof/logs/week3-cargo-run.txt`](../proof/logs/week3-cargo-run.txt)

## Пример сессии
```
> new ness
> new bob
> airdrop ness 2
> transfer ness bob 0.5
> transfer bob ness 9        # ошибка: insufficient funds
> balance carol              # ошибка: account not found
> accounts
> history
> exit
```

## Какие конструкции Rust используются и где они встретятся в Solana

| Конструкция | В программе | В Solana / Anchor |
|---|---|---|
| `struct` + `impl` | `Account`, `Ledger` | `#[account] pub struct Counter { … }` |
| `enum` с данными | `TxKind`, `Command` | инструкции программы, `Result`, `Option` |
| Свой тип ошибок + `Display` | `LedgerError` | `#[error_code] enum CounterError` |
| `Result<T>` и оператор `?` | все методы `Ledger` | каждая инструкция возвращает `Result<()>` |
| `match` (в т.ч. по срезам) | разбор команд `FromStr` | диспатч инструкций по discriminator |
| `Option` → `Result` (`ok_or`) | `get` / `get_mut` | `checked_add(...).ok_or(Error::Overflow)?` |
| Checked-арифметика | `checked_add` для балансов | защита от overflow в Counter (неделя 5) |
| Заимствования `&` / `&mut` | `&Ledger`, `&mut Ledger` | `&mut ctx.accounts.counter` |
| Трейты (`Display`, `FromStr`) | форматирование, парсинг | `AnchorSerialize`, `AnchorDeserialize` |
| Коллекции `HashMap`, `Vec` | аккаунты, история | работа с данными на клиенте и в тестах |
| `#[cfg(test)]` unit-тесты | 6 тестов | тесты программ (LiteSVM, `cargo test`) |
| Константы | `LAMPORTS_PER_SOL`, `TX_FEE_LAMPORTS` | `LAMPORTS_PER_SOL`, лимиты длины строк |

Первая версия (простой калькулятор SOL → lamports) сохранена в `main_v1_backup.rs.txt`.
