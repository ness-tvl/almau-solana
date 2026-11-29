// Liquidity Vault helpers: PDAs, account decoding and instruction building from the program IDL.
import { AccountMeta, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { BN, BorshCoder, Idl } from "@anchor-lang/core";
import * as fs from "fs";
import * as path from "path";
import * as R from "./raydium";

export const VAULT_PROGRAM_ID = new PublicKey("CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne");
export const NESS_MINT = new PublicKey("6YFZpZNubXndLAduv2uiPa3LCE3wdSRigtrcLGwojEyZ");

export function loadIdl(file = path.join(__dirname, "target/idl/week8_vault.json")): Idl {
  if (!fs.existsSync(file)) throw new Error(`IDL not found at ${file}. Run: anchor build`);
  return JSON.parse(fs.readFileSync(file, "utf-8"));
}

const seed = (s: string) => Buffer.from(s);
const pda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, VAULT_PROGRAM_ID)[0];

export function vaultAddresses(underlying: PublicKey) {
  const vault = pda([seed("vault"), underlying.toBuffer()]);
  return {
    vault,
    shareMint: pda([seed("share"), vault.toBuffer()]),
    vaultTokens: pda([seed("vault_tokens"), vault.toBuffer()]),
    strategy: pda([seed("strategy"), vault.toBuffer()]),
    authority: pda([seed("authority"), vault.toBuffer()]),
    position: (user: PublicKey) => pda([seed("user"), vault.toBuffer(), user.toBuffer()]),
  };
}

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

export class VaultClient {
  coder: BorshCoder;
  constructor(public idl: Idl) {
    this.coder = new BorshCoder(idl);
  }

  /** Builds an instruction: accounts in IDL order (camelCase keys), args by their IDL (snake_case) names. */
  ix(name: string, accounts: Record<string, PublicKey>, args: Record<string, unknown> = {}, remaining: AccountMeta[] = []) {
    const def = (this.idl.instructions as any[]).find((i) => i.name === name);
    if (!def) throw new Error(`Instruction ${name} not in IDL — is the program up to date? Run: anchor build`);
    const keys: AccountMeta[] = def.accounts.map((a: any) => {
      const key = accounts[camel(a.name)] ?? (a.address ? new PublicKey(a.address) : undefined);
      if (!key) throw new Error(`${name}: missing account ${camel(a.name)}`);
      return { pubkey: key, isSigner: !!a.signer, isWritable: !!a.writable };
    });
    return new TransactionInstruction({
      programId: VAULT_PROGRAM_ID,
      keys: [...keys, ...remaining],
      data: this.coder.instruction.encode(name, args),
    });
  }

  /** Decodes an account; field names are returned in camelCase. */
  decode<T = any>(account: "VaultConfig" | "Strategy" | "UserPosition", data: Buffer): T {
    const raw = this.coder.accounts.decode(account, data) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [camel(k), v])) as T;
  }
}

export const SYSTEM = SystemProgram.programId;
export { BN };
export { R };
