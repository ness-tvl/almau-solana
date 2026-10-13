# NESS Vault: веб-интерфейс (неделя 8)

Одностраничный dApp для программы Liquidity Vault `CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne` в Solana devnet.

**Онлайн:** https://ness-tvl.github.io/almau-solana/week8-vault/app/ (GitHub Pages)

## Что умеет
- **Без кошелька:** читает vault прямо из devnet. Показывает заполнение лимита депозитов на диске, лимит, комиссию, статус, выпущенные share-токены и все PDA со ссылками на Explorer.
- **С кошельком (Phantom / Solflare / Backpack):** баланс SOL и NESS, своя позиция, кнопки «Открыть позицию» и «Закрыть позицию».
- **Если подключён admin vault:** форма настроек (лимит, комиссия, пауза), то есть инструкция `update_config`.
- Журнал транзакций со ссылками на Solana Explorer и понятными сообщениями об ошибках программы (`Unauthorized`, `VaultPaused`, …).
- Кнопки «Внести NESS» и «Вывести» есть, но неактивны: они появятся на неделях 9–10.

## Как устроено
- Чистый HTML + JS, без сборки. Единственная зависимость — `@solana/web3.js` 1.99, она лежит в `vendor/`.
- Инструкции собираются вручную по IDL: 8-байтный Anchor discriminator + Borsh-аргументы (`Option<u64>`, `Option<u16>`, `Option<bool>`). Байты сверены с `BorshCoder` из `@anchor-lang/core`.
- Аккаунты `VaultConfig` и `UserPosition` декодируются через `DataView` по раскладке из IDL.
- PDA вычисляются в браузере теми же seeds, что в программе: `["vault", mint]`, `["share", vault]`, `["vault_tokens", vault]`, `["user", vault, wallet]`.
- Транзакция подписывается кошельком (`signTransaction`) и отправляется в devnet. Подтверждение ждём опросом `getSignatureStatuses`, без websocket.

## Запуск локально
Кошельки не работают со страницами `file://`, поэтому нужен локальный сервер:
```bash
cd week8-vault/app
python3 -m http.server 8080      # или: npx serve .
```
Открыть http://localhost:8080 в браузере с установленным Phantom.

## Настройка Phantom для devnet
1. Phantom → Настройки → Developer Settings → **Testnet Mode** → Solana **Devnet**.
2. Новый кошелёк Phantom: пополнить на https://faucet.solana.com и нажать «Открыть позицию».
3. Чтобы видеть админ-панель, нужен кошелёк admin (`3YTd…hmA`). Его ключ из Solana CLI можно импортировать в Phantom (Add account → Import private key). Это только для devnet-кошелька, никогда не делайте так с кошельком, где есть реальные деньги.
