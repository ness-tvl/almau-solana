// Week 2: Transaction Detective — dump accounts, instructions and programs of real devnet txs
// Usage: npx ts-node inspect.ts            (inspects the default list below)
//        npx ts-node inspect.ts <SIG> ...   (inspects your own signatures)
import { Connection, PublicKey, clusterApiUrl, ParsedInstruction, PartiallyDecodedInstruction } from "@solana/web3.js";
import * as fs from "fs";

const DEFAULT: Record<string, string> = {
  "1. SOL transfer (week 1)":
    "2wnjwSnuEPE7Tdji3xEsue4VwWAe6QNt3QBzLq54Y24mpMqyaTTLfztev99NryMXXPwVoqXutFrUJcdJJbiHsry6",
  "2. Native program call (week 4)":
    "3Hyvyn3kFLrJMqWpWAXe6gbqAVGeZMeQDC64HntA9BiHBtnf81Sw3f8xqb1iPQzyKL4Khx7sNNNFqfBDDJyAQiXL",
  "3. Anchor increment (week 5)":
    "433ELcpd2VxQMfhn36NM5HqTpydBueN3t4zrvBEcrbdgZSwFLDJfzn4ivjZSN6EeNFC6AyjQ118Z1Bh2ijmcxiEC",
  "4. PDA profile create (week 6)":
    "4zc1JyvxKjCAkU7qvSKjhq8cho9Ey2etCHWUi6oYoqTcz3jFXAbLJpFJs4uhdpzQKqwxrLTCajPZZTApcqz3J6sT",
  "5. Token-2022 mint create (week 7)":
    "B5t3gQxU1iCXDZ4eboWZZRww6gKcAwiApm3cdzxzWJcKwKc9uhhcNFvvaExutW5qCMsJtKzXf7XoWeVN2dvB19M",
  "6. Token transfer (week 7)":
    "5o4MUyJGTdsYbcfDxAU2M5A9mPUgNMnEDaQNxTXwj8taJSpvS8GmtQYRUzD4qvjzSVhLRkPQCYW3aWLyU7LhP6sw",
};

const KNOWN: Record<string, string> = {
  "11111111111111111111111111111111": "System Program",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb": "Token-2022 Program",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA": "SPL Token Program",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL": "Associated Token Account Program",
  "ComputeBudget111111111111111111111111111111": "Compute Budget Program",
  "BPFLoaderUpgradeab1e11111111111111111111111": "BPF Upgradeable Loader",
  "SysvarRent111111111111111111111111111111111": "Sysvar: Rent",
  "SysvarC1ock11111111111111111111111111111111": "Sysvar: Clock",
  "EkHMDik3nhk8WDE4GXRBR9xsC57rBPW7JCxj3TZsnERH": "Week 4 native program",
  "Ahb8ixuUdBVmNZDc8hpbwcxRrro2Jmj9cFgMKAkzaXqw": "Week 5 Anchor counter",
  "T5HVprUq7anMnSP3QuX1jJakU3mmVd4g472YD5DkNKz": "Week 6 Anchor profile",
};
const label = (k: string) => (KNOWN[k] ? `${k} (${KNOWN[k]})` : k);

function describeIx(ix: ParsedInstruction | PartiallyDecodedInstruction) {
  const programId = ix.programId.toBase58();
  if ("parsed" in ix) {
    return { program: label(programId), type: ix.parsed?.type ?? ix.program, info: ix.parsed?.info ?? ix.parsed };
  }
  return {
    program: label(programId),
    accounts: ix.accounts.map((a: PublicKey) => label(a.toBase58())),
    dataBase58: ix.data,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const targets: Record<string, string> = args.length
    ? Object.fromEntries(args.map((s, i) => [`tx ${i + 1}`, s]))
    : DEFAULT;

  const conn = new Connection(clusterApiUrl("devnet"), "confirmed");
  const report: any[] = [];

  for (const [name, sig] of Object.entries(targets)) {
    const tx = await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (!tx) {
      console.log(`\n### ${name}\n  not found: ${sig}`);
      report.push({ name, signature: sig, error: "not found" });
      continue;
    }
    const keys = tx.transaction.message.accountKeys;
    const entry = {
      name,
      signature: sig,
      explorer: `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
      slot: tx.slot,
      blockTime: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null,
      status: tx.meta?.err ? `FAILED ${JSON.stringify(tx.meta.err)}` : "success",
      feeLamports: tx.meta?.fee,
      computeUnits: tx.meta?.computeUnitsConsumed,
      signatures: tx.transaction.signatures.length,
      accounts: keys.map((k, i) => ({
        index: i,
        pubkey: label(k.pubkey.toBase58()),
        signer: k.signer,
        writable: k.writable,
        lamportsBefore: tx.meta?.preBalances[i],
        lamportsAfter: tx.meta?.postBalances[i],
      })),
      instructions: tx.transaction.message.instructions.map(describeIx),
      innerInstructions: (tx.meta?.innerInstructions ?? []).map((g) => ({
        parentIndex: g.index,
        instructions: g.instructions.map(describeIx),
      })),
      tokenBalancesBefore: tx.meta?.preTokenBalances,
      tokenBalancesAfter: tx.meta?.postTokenBalances,
      logs: tx.meta?.logMessages,
    };
    report.push(entry);

    console.log(`\n### ${name}`);
    console.log(`  ${entry.explorer}`);
    console.log(`  slot ${entry.slot} | ${entry.blockTime} | ${entry.status} | fee ${entry.feeLamports} lamports | CU ${entry.computeUnits}`);
    console.log("  Accounts:");
    for (const a of entry.accounts) {
      const flags = [a.signer ? "signer" : "", a.writable ? "writable" : "readonly"].filter(Boolean).join(", ");
      console.log(`    [${a.index}] ${a.pubkey}  <${flags}>`);
    }
    console.log("  Instructions:");
    entry.instructions.forEach((ix: any, i: number) =>
      console.log(`    #${i} ${ix.program}${ix.type ? " :: " + ix.type : ""}`)
    );
    for (const g of entry.innerInstructions) {
      g.instructions.forEach((ix: any) =>
        console.log(`      ↳ inner (from #${g.parentIndex}) ${ix.program}${ix.type ? " :: " + ix.type : ""}`)
      );
    }
  }

  fs.writeFileSync("detective.json", JSON.stringify(report, null, 2));
  console.log("\nSaved full report to detective.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
