# Неделя 4: первая Solana Program (нативная, без Anchor)

Программа на чистом `solana-program 5.1`: принимает любую инструкцию, пишет в лог приветствие, адрес вызывающего и данные инструкции.

- **Program ID (devnet):** [`EkHMDik3nhk8WDE4GXRBR9xsC57rBPW7JCxj3TZsnERH`](https://explorer.solana.com/address/EkHMDik3nhk8WDE4GXRBR9xsC57rBPW7JCxj3TZsnERH?cluster=devnet)
- **Вызов программы:** [3Hyvyn3k…](https://explorer.solana.com/tx/3Hyvyn3kFLrJMqWpWAXe6gbqAVGeZMeQDC64HntA9BiHBtnf81Sw3f8xqb1iPQzyKL4Khx7sNNNFqfBDDJyAQiXL?cluster=devnet), в логах `Hello from AlmaU Solana Week 4!`
- **Логи:** [`proof/logs/week4-build-deploy.txt`](../proof/logs/week4-build-deploy.txt), [`proof/logs/week4-hello-client.txt`](../proof/logs/week4-hello-client.txt)

## Почему `target/deploy/` был пустой
В `Cargo.toml` не было `crate-type = ["cdylib", "lib"]`. Без `cdylib` cargo собирает только Rust-библиотеку, а `.so` для деплоя не создаётся.

## Запуск
```bash
cargo build-sbf
solana program deploy target/deploy/week4_solana_program.so
solana program show <PROGRAM_ID>

npm i
npx ts-node client/hello.ts <PROGRAM_ID>
```

## Результат вызова
```
Program log: Hello from AlmaU Solana Week 4!
Program log: Accounts passed: 1
Program log: Caller: 3YTdTiXjtaU92jmA3YSNwdtaEx9GzbwNuNgTegoNAhmA (signer: true)
Program log: Instruction data (utf8): AlmaU week 4
Program EkHMDik3… consumed 5294 of 200000 compute units
```
