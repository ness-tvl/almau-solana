// Tiny chain abstraction: the same scripts run against devnet (Connection) and in local tests (LiteSVM).
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SendTransactionError,
  Transaction,
  TransactionInstruction,
  clusterApiUrl,
} from "@solana/web3.js";
import * as fs from "fs";
import * as os from "os";

export interface ChainAccount {
  data: Buffer;
  owner: PublicKey;
  lamports: number;
}

export interface Chain {
  getAccount(address: PublicKey): Promise<ChainAccount | null>;
  rent(dataLen: number): Promise<number>;
  /** Sends one transaction and returns its signature. Throws with program logs on failure. */
  send(ixs: TransactionInstruction[], signers: Keypair[], computeUnits?: number): Promise<string>;
  explorerTx(sig: string): string;
  explorerAddress(address: PublicKey): string;
}

export class DevnetChain implements Chain {
  connection = new Connection(process.env.RPC_URL ?? clusterApiUrl("devnet"), "confirmed");

  async getAccount(address: PublicKey) {
    const a = await this.connection.getAccountInfo(address);
    return a ? { data: a.data as Buffer, owner: a.owner, lamports: a.lamports } : null;
  }
  rent(dataLen: number) {
    return this.connection.getMinimumBalanceForRentExemption(dataLen);
  }
  async send(ixs: TransactionInstruction[], signers: Keypair[], computeUnits = 400_000) {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }), ...ixs);
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash();
    tx.recentBlockhash = blockhash;
    tx.feePayer = signers[0].publicKey;
    tx.sign(...signers);
    try {
      const sig = await this.connection.sendRawTransaction(tx.serialize());
      const res = await this.connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
      return sig;
    } catch (e: any) {
      if (e instanceof SendTransactionError) {
        const logs = await e.getLogs(this.connection).catch(() => e.logs);
        throw new Error(`${e.message}\n${(logs ?? []).join("\n")}`);
      }
      throw e;
    }
  }
  explorerTx(sig: string) {
    return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
  }
  explorerAddress(a: PublicKey) {
    return `https://explorer.solana.com/address/${a.toBase58()}?cluster=devnet`;
  }
}

export function loadWallet(): Keypair {
  const path = process.env.WALLET ?? `${os.homedir()}/.config/solana/week4.json`;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path, "utf-8"))));
}

/** Token account balance in raw units (works for SPL Token and Token-2022). */
export async function tokenBalance(chain: Chain, account: PublicKey): Promise<bigint> {
  const a = await chain.getAccount(account);
  return a ? a.data.readBigUInt64LE(64) : 0n;
}

export const ui = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals;
export const toRaw = (amount: string, decimals: number): bigint => {
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error(`Bad amount: ${amount}`);
  const [w, f = ""] = amount.split(".");
  return BigInt(w + f.padEnd(decimals, "0").slice(0, decimals));
};
