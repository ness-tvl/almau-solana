// LiteSVM-backed Chain for local end-to-end tests with the real Raydium CLMM program.
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import { address, getTransactionDecoder, lamports as kitLamports } from "@solana/kit";
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { Chain } from "../chain";

export class LiteChain implements Chain {
  svm: LiteSVM;
  private n = 0;
  constructor() {
    this.svm = new LiteSVM();
    const clock = this.svm.getClock();
    clock.unixTimestamp = BigInt(Math.floor(Date.now() / 1000));
    this.svm.setClock(clock);
  }
  addProgram(id: PublicKey, file: string) {
    this.svm.addProgramFromFile(address(id.toBase58()), file);
  }
  airdrop(to: PublicKey, sol: number) {
    this.svm.airdrop(address(to.toBase58()), kitLamports(BigInt(sol * 1e9)));
  }
  setAccount(addr: PublicKey, owner: PublicKey, data: Buffer, lamports?: number) {
    this.svm.setAccount({
      address: address(addr.toBase58()),
      programAddress: address(owner.toBase58()),
      data: new Uint8Array(data),
      executable: false,
      lamports: kitLamports(BigInt(lamports ?? Number(this.svm.minimumBalanceForRentExemption(BigInt(data.length))))),
      space: BigInt(data.length),
    });
  }
  async getAccount(addr: PublicKey) {
    const a = this.svm.getAccount(address(addr.toBase58()));
    if (!a.exists) return null;
    return { data: Buffer.from(a.data), owner: new PublicKey(a.programAddress), lamports: Number(a.lamports) };
  }
  async rent(len: number) {
    return Number(this.svm.minimumBalanceForRentExemption(BigInt(len)));
  }
  async send(ixs: TransactionInstruction[], signers: Keypair[], computeUnits = 400_000) {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }), ...ixs);
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = signers[0].publicKey;
    tx.sign(...signers);
    const decoded = getTransactionDecoder().decode(tx.serialize());
    const res = this.svm.sendTransaction(decoded as any);
    this.svm.expireBlockhash();
    if (res instanceof FailedTransactionMetadata) {
      throw new Error(`Transaction failed: ${res.err()}\n${res.meta().logs().join("\n")}`);
    }
    this.lastLogs = res.logs();
    this.n++;
    return `local-tx-${this.n}`;
  }
  lastLogs: string[] = [];
  explorerTx(sig: string) {
    return sig;
  }
  explorerAddress(a: PublicKey) {
    return a.toBase58();
  }
}
