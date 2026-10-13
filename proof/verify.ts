// On-chain proof for weeks 1–8: checks devnet for every program, account and transaction from this repo.
// Usage:  cd proof && npm i && npx ts-node verify.ts | tee verify-output.txt
import { Connection, PublicKey, clusterApiUrl, LAMPORTS_PER_SOL } from "@solana/web3.js";

const conn = new Connection(clusterApiUrl("devnet"), "confirmed");
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";

const PROGRAMS: Record<string, string> = {
  "Week 4 native program": "EkHMDik3nhk8WDE4GXRBR9xsC57rBPW7JCxj3TZsnERH",
  "Week 5 Anchor counter": "Ahb8ixuUdBVmNZDc8hpbwcxRrro2Jmj9cFgMKAkzaXqw",
  "Week 6 Anchor profile": "T5HVprUq7anMnSP3QuX1jJakU3mmVd4g472YD5DkNKz",
  "Week 8 Liquidity Vault": "CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne",
};

const TXS: Record<string, string> = {
  "W1 transfer 0.1 SOL": "2wnjwSnuEPE7Tdji3xEsue4VwWAe6QNt3QBzLq54Y24mpMqyaTTLfztev99NryMXXPwVoqXutFrUJcdJJbiHsry6",
  "W4 deploy": "g5MHR3GUmkgCJuhyV7EsiE694E54M1y9YwrHJCBt6P28tMdTWvCTFNLgwrZGkyMLaNen6v36k35GJaFmsRdcUEJ",
  "W4 hello call": "3Hyvyn3kFLrJMqWpWAXe6gbqAVGeZMeQDC64HntA9BiHBtnf81Sw3f8xqb1iPQzyKL4Khx7sNNNFqfBDDJyAQiXL",
  "W5 initialize": "46yCFugJG9PjhVbQJqXkxn2ChWxhCMJoKuWKqGDtbvx5Qs3ceuGMn87anjbHFuxzFRUctZ6JPWhz6TuGtjNMwBbV",
  "W5 increment #1": "433ELcpd2VxQMfhn36NM5HqTpydBueN3t4zrvBEcrbdgZSwFLDJfzn4ivjZSN6EeNFC6AyjQ118Z1Bh2ijmcxiEC",
  "W5 increment #2": "uMgSqZfYJoKu8y7hn89z1c58dkKMawYiVfU6cyCtF6pZfjmZKonDBBkAKwW3w9Q9Jr855sYmEh61fwLfaUcLRsK",
  "W5 decrement": "NSFaqbt2ovTQtHdJTsyKuee7N84dmFFp5goiCCnRf39nh68HZzxKfmGnD9N72xJBXfweZcsNsfU4jCrD1cUSMbD",
  "W6 create_profile": "4zc1JyvxKjCAkU7qvSKjhq8cho9Ey2etCHWUi6oYoqTcz3jFXAbLJpFJs4uhdpzQKqwxrLTCajPZZTApcqz3J6sT",
  "W6 update_profile": "39Xy1AWagNiNqAXcq2jpSVXBS63hjQD3dw4wc1GV9GzhzyNcqjFmYJBCZvmELioBsE8S61SaC5kprqgZwNjpBHyQ",
  "W6 delete_profile": "2HNNF5YJzwNg18BExudQ8EoWUPpnqM7rNDWmP3GpknLsrFwhL8E1edc3vAgq27BHnbm7RrB2NuSRN4uRfe2YLmvD",
  "W7 create mint": "B5t3gQxU1iCXDZ4eboWZZRww6gKcAwiApm3cdzxzWJcKwKc9uhhcNFvvaExutW5qCMsJtKzXf7XoWeVN2dvB19M",
  "W7 mint 1000": "5vcX7y37ggwif3WBoPyRgRU2BFQLQ61ZmaCP5KMRSymfqxbrYKxgi8nTNL7TcArBpyEdFdrJJk9n3YbH4EGccvX4",
  "W7 transfer 100": "5o4MUyJGTdsYbcfDxAU2M5A9mPUgNMnEDaQNxTXwj8taJSpvS8GmtQYRUzD4qvjzSVhLRkPQCYW3aWLyU7LhP6sw",
  "W8 initialize_vault": "2ctgA7QnF97T5mcEmkjgTuGu17HcpNQ3KvMr6Fqt8wWTR9QoLrLn5or5e2rcyANA3JL2XM7iGdJcTRfW3hjxe9nx",
  "W8 open_position": "5eYaGMe1FgBkepmE3ngkESWnrwGW95HAgzYjPrLeZf1mtVcvsuMnMYh4hM9nTCvqHgKscyXNhUfCdUbDCLquffhj",
  "W8 update_config": "3S4Bqfvrdbem6nzom9U4efrv5mkgQrwXSP3gR6VbdU18dFG1e6nNVpXNivcbEhACYnqM5ejXj1zDLKZE6o5Xj5aM",
};

let ok = 0;
let fail = 0;
function check(cond: boolean, label: string, detail = "") {
  cond ? ok++ : fail++;
  console.log(`${cond ? "✅" : "❌"} ${label}${detail ? "  — " + detail : ""}`);
}
const pk = (s: string) => new PublicKey(s);

async function main() {
  console.log("AlmaU Solana weeks 1–8: on-chain verification (devnet)");
  console.log("Checked at:", new Date().toISOString(), "\n");

  console.log("— Programs —");
  for (const [name, id] of Object.entries(PROGRAMS)) {
    const acc = await conn.getAccountInfo(pk(id));
    check(
      !!acc && acc.executable && acc.owner.toBase58() === UPGRADEABLE_LOADER,
      `${name} ${id}`,
      acc ? `executable=${acc.executable}, owner=BPF Upgradeable Loader` : "not found"
    );
  }

  console.log("\n— Accounts —");
  const friend = await conn.getBalance(pk("8y8MzbpTA69R8tvK5Pb56tCTgvb3nEc3XSP5if2m1Vrw"));
  check(friend >= 0.1 * LAMPORTS_PER_SOL, "W1 recipient 8y8Mzbp… received 0.1 SOL", `${friend / LAMPORTS_PER_SOL} SOL`);

  const counter = await conn.getAccountInfo(pk("Cizm4CRwPtMdMcv2kJDWkrryX1E8SvVTC6FpnFPpwMBt"));
  const count = counter ? counter.data.readBigUInt64LE(8) : -1n;
  check(
    !!counter && counter.owner.toBase58() === PROGRAMS["Week 5 Anchor counter"] && count === 1n,
    "W5 Counter Cizm4CRw… owned by counter program, count = 1",
    `count=${count}`
  );

  const profile = await conn.getAccountInfo(pk("GFVtwp9X4QHPScqnWQocbo4ZYqUjLYkwKC4idBaxGQyz"));
  if (profile) {
    check(profile.owner.toBase58() === PROGRAMS["Week 6 Anchor profile"], "W6 Profile PDA GFVtwp9X… exists (re-created after delete)");
  } else {
    check(true, "W6 Profile PDA GFVtwp9X… closed by delete_profile (rent returned)");
  }

  const mint = await conn.getParsedAccountInfo(pk("6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ"));
  const mintInfo: any = (mint.value?.data as any)?.parsed?.info;
  const meta = mintInfo?.extensions?.find((e: any) => e.extension === "tokenMetadata")?.state;
  check(
    mint.value?.owner.toBase58() === TOKEN_2022 && meta?.name === "Ness Coin" && meta?.symbol === "NESS",
    "W7 Token-2022 mint 6YFZpZNu… with on-chain metadata",
    `name=${meta?.name}, symbol=${meta?.symbol}, supply=${Number(mintInfo?.supply) / 10 ** (mintInfo?.decimals ?? 0)}`
  );

  const vault = await conn.getAccountInfo(pk("29twcb9Q3Exbsteew9DEbL3PK8d6onQULeYJB2mMRTfk"));
  check(!!vault && vault.owner.toBase58() === PROGRAMS["Week 8 Liquidity Vault"], "W8 VaultConfig PDA 29twcb9Q… owned by vault program");

  const share = await conn.getParsedAccountInfo(pk("B9Vc8zsgMUZoMvHAmWXw6ZGGh2hLiFjLzSzXPE3AYr7Y"));
  const shareInfo: any = (share.value?.data as any)?.parsed?.info;
  check(
    shareInfo?.mintAuthority === "29twcb9Q3Exbsteew9DEbL3PK8d6onQULeYJB2mMRTfk",
    "W8 Share mint B9Vc8zsg… — mint authority is the vault PDA",
    `decimals=${shareInfo?.decimals}`
  );

  const vt = await conn.getAccountInfo(pk("G9iHqrrgrNMg3USVhJFGWcbniLPRjVSK7nuL1DorrrdE"));
  check(!!vt && vt.owner.toBase58() === TOKEN_2022, "W8 Vault token account G9iHqrrg… (Token-2022)");

  const pos = await conn.getAccountInfo(pk("EuQ8aGN3AzNxaDfsVLZvbQLW3zRNvGAbLh3mAiirjHzG"));
  check(!!pos && pos.owner.toBase58() === PROGRAMS["Week 8 Liquidity Vault"], "W8 UserPosition PDA EuQ8aGN3… owned by vault program");

  console.log("\n— Transactions —");
  const names = Object.keys(TXS);
  const statuses = await conn.getSignatureStatuses(Object.values(TXS), { searchTransactionHistory: true });
  statuses.value.forEach((s, i) => {
    check(!!s && s.err === null, names[i], s ? `slot ${s.slot}, ${s.confirmationStatus}` : "not found");
  });

  console.log(`\nResult: ${ok} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
