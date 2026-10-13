# Неделя 5: Anchor Counter + client

Программа-счётчик на Anchor 1.2.1 и TypeScript-клиент.

- `initialize` создаёт аккаунт счётчика (count = 0) и записывает `authority`.
- `increment` / `decrement` используют `checked_add` / `checked_sub`: переполнение и уход ниже нуля дают ошибку.
- Менять счётчик может только `authority` (`has_one = authority`).

**Program ID (devnet):** [`Ahb8ixuUdBVmNZDc8hpbwcxRrro2Jmj9cFgMKAkzaXqw`](https://explorer.solana.com/address/Ahb8ixuUdBVmNZDc8hpbwcxRrro2Jmj9cFgMKAkzaXqw?cluster=devnet)  
**Аккаунт счётчика:** [`Cizm4CRwPtMdMcv2kJDWkrryX1E8SvVTC6FpnFPpwMBt`](https://explorer.solana.com/address/Cizm4CRwPtMdMcv2kJDWkrryX1E8SvVTC6FpnFPpwMBt?cluster=devnet)

| Шаг | count | Транзакция |
|---|---|---|
| initialize | 0 | [46yCFugJ…](https://explorer.solana.com/tx/46yCFugJG9PjhVbQJqXkxn2ChWxhCMJoKuWKqGDtbvx5Qs3ceuGMn87anjbHFuxzFRUctZ6JPWhz6TuGtjNMwBbV?cluster=devnet) |
| increment | 1 | [433ELcpd…](https://explorer.solana.com/tx/433ELcpd2VxQMfhn36NM5HqTpydBueN3t4zrvBEcrbdgZSwFLDJfzn4ivjZSN6EeNFC6AyjQ118Z1Bh2ijmcxiEC?cluster=devnet) |
| increment | 2 | [uMgSqZfY…](https://explorer.solana.com/tx/uMgSqZfYJoKu8y7hn89z1c58dkKMawYiVfU6cyCtF6pZfjmZKonDBBkAKwW3w9Q9Jr855sYmEh61fwLfaUcLRsK?cluster=devnet) |
| decrement | 1 | [NSFaqbt2…](https://explorer.solana.com/tx/NSFaqbt2ovTQtHdJTsyKuee7N84dmFFp5goiCCnRf39nh68HZzxKfmGnD9N72xJBXfweZcsNsfU4jCrD1cUSMbD?cluster=devnet) |

Логи: [`proof/logs/week5-build-deploy.txt`](../proof/logs/week5-build-deploy.txt), [`proof/logs/week5-client.txt`](../proof/logs/week5-client.txt)

## Запуск
```bash
anchor keys sync && anchor build && anchor deploy --provider.cluster devnet
npm i
npx ts-node client/client.ts
```
Код программы: [`programs/week5-counter/src/lib.rs`](programs/week5-counter/src/lib.rs), клиент: [`client/client.ts`](client/client.ts).
