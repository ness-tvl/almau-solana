# Неделя 1: Вход в Web3, первая транзакция в Solana

**Сеть:** devnet  
**Кошелёк:** `3YTdTiXjtaU92jmA3YSNwdtaEx9GzbwNuNgTegoNAhmA` (файл `~/.config/solana/week4.json`)

## 1. Кошелёк и тестовый SOL

```bash
solana-keygen new -o ~/.config/solana/week4.json
solana config set --url devnet --keypair ~/.config/solana/week4.json
solana airdrop 2          # или веб-кран https://faucet.solana.com
solana balance            # 5 SOL
```

Кошелёк в Solana — это пара ключей Ed25519: публичный ключ (адрес, base58) и приватный ключ, которым подписываются транзакции. Сам «аккаунт» с балансом появляется в сети, когда на адрес приходят лампорты (1 SOL = 1 000 000 000 lamports).

## 2. Первая транзакция: перевод 0.1 SOL

```bash
solana-keygen new --no-bip39-passphrase -o ~/friend.json
solana transfer $(solana-keygen pubkey ~/friend.json) 0.1 --allow-unfunded-recipient
```

`--allow-unfunded-recipient` нужен, потому что у получателя ещё нет аккаунта в сети: перевод его создаёт.

**Signature:** `2wnjwSnuEPE7Tdji3xEsue4VwWAe6QNt3QBzLq54Y24mpMqyaTTLfztev99NryMXXPwVoqXutFrUJcdJJbiHsry6`  
**Explorer:** https://explorer.solana.com/tx/2wnjwSnuEPE7Tdji3xEsue4VwWAe6QNt3QBzLq54Y24mpMqyaTTLfztev99NryMXXPwVoqXutFrUJcdJJbiHsry6?cluster=devnet

## 3. Разбор транзакции в Solana Explorer

| Поле | Значение | Что это значит |
|---|---|---|
| Result | Success | транзакция выполнена и подтверждена |
| Slot | 510 766 340 | номер слота (~400 мс), в который транзакция попала в блок |
| Timestamp | 2026-10-13 21:50:09 UTC | время блока |
| Fee | 5 000 lamports (0.000005 SOL) | базовая комиссия: 5 000 lamports за одну подпись |
| Compute units | 150 | «вычисления», потраченные System Program; простой перевод почти ничего не стоит |

**Аккаунты транзакции:**

| # | Адрес | Роль | Баланс до → после |
|---|---|---|---|
| 0 | `3YTd…hmA` (мой кошелёк) | **signer, writable**, fee payer | 3.409586086 → 3.309581086 SOL (−0.100005 = 0.1 перевод + 0.000005 комиссия) |
| 1 | `8y8M…1Vrw` (получатель) | writable | 0 → 0.1 SOL |
| 2 | `1111…1111` System Program | readonly, программа | без изменений |

**Инструкция:** одна, `System Program :: transfer` (source = мой кошелёк, destination = `8y8M…1Vrw`, lamports = 100 000 000).

**Выводы:**
- Транзакция = подписи + сообщение (список аккаунтов, recent blockhash, инструкции).
- Первый аккаунт всегда fee payer, он обязан подписать транзакцию.
- Аккаунты, чьи балансы меняются, помечены как writable; программа только читается.
- Перевод SOL выполняет встроенная System Program, своего кода писать не нужно.

Лог терминала: [`proof/logs/week1-transfer.txt`](../proof/logs/week1-transfer.txt)

## Скриншоты для отчёта
1. `solana balance` с балансом кошелька.
2. Вывод `solana transfer` с Signature.
3. Страница транзакции в Explorer (Overview + Account Input(s) + Instruction).
