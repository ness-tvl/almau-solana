# Неделя 6: Accounts, PDAs. Децентрализованный on-chain профиль

Профиль пользователя хранится в **PDA** с seeds `["profile", user_pubkey]`:
- у каждого кошелька ровно один профиль;
- адрес вычисляется детерминированно, приватного ключа у аккаунта нет;
- `bump` хранится в аккаунте.

Инструкции:
- `create_profile(username, bio)`: `init` PDA, валидация username (1–32 байта) и bio (≤ 200 байт).
- `update_profile`: только владелец, `updated_at` обновляется.
- `delete_profile`: `close = user`, рента возвращается владельцу.

**Program ID (devnet):** [`T5HVprUq7anMnSP3QuX1jJakU3mmVd4g472YD5DkNKz`](https://explorer.solana.com/address/T5HVprUq7anMnSP3QuX1jJakU3mmVd4g472YD5DkNKz?cluster=devnet)  
**Profile PDA:** [`GFVtwp9X4QHPScqnWQocbo4ZYqUjLYkwKC4idBaxGQyz`](https://explorer.solana.com/address/GFVtwp9X4QHPScqnWQocbo4ZYqUjLYkwKC4idBaxGQyz?cluster=devnet) (bump 255)

| Шаг | Результат | Транзакция |
|---|---|---|
| create `ness` | профиль создан | [4zc1Jyvx…](https://explorer.solana.com/tx/4zc1JyvxKjCAkU7qvSKjhq8cho9Ey2etCHWUi6oYoqTcz3jFXAbLJpFJs4uhdpzQKqwxrLTCajPZZTApcqz3J6sT?cluster=devnet) |
| create повторно | **ошибка `already in use`**: один кошелёк = один профиль | не прошла симуляцию |
| update `ness_dev` | username и bio изменены | [39Xy1AWa…](https://explorer.solana.com/tx/39Xy1AWagNiNqAXcq2jpSVXBS63hjQD3dw4wc1GV9GzhzyNcqjFmYJBCZvmELioBsE8S61SaC5kprqgZwNjpBHyQ?cluster=devnet) |
| delete | PDA закрыт, рента возвращена | [2HNNF5YJ…](https://explorer.solana.com/tx/2HNNF5YJzwNg18BExudQ8EoWUPpnqM7rNDWmP3GpknLsrFwhL8E1edc3vAgq27BHnbm7RrB2NuSRN4uRfe2YLmvD?cluster=devnet) |

Логи: [`proof/logs/week6-build-deploy.txt`](../proof/logs/week6-build-deploy.txt), [`proof/logs/week6-client.txt`](../proof/logs/week6-client.txt)

## Запуск
```bash
anchor keys sync && anchor build && anchor deploy --provider.cluster devnet
npm i
npx ts-node client/client.ts create "ness" "AlmaU student, building on Solana"
npx ts-node client/client.ts show
npx ts-node client/client.ts update "ness_dev" "Rust & Anchor learner, Week 6 PDA profile"
npx ts-node client/client.ts delete
```
