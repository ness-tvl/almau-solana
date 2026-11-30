//! Liquidity Vault (AlmaU Solana, weeks 8–12)
//!
//! Week 8  — skeleton: VaultConfig PDA, share mint PDA, vault token account PDA, UserPosition PDA
//! Week 9  — deposit: user sends the underlying token, receives share tokens (their part of the vault)
//! Week 10 — withdraw: share tokens are burned, the vault returns tokens via CPI signed by its PDA
//! Week 12 — swap from the vault through a Raydium CLMM pool with a minimum-output (slippage) check
//!
//! PDAs
//!   VaultConfig   ["vault", underlying_mint]
//!   share mint    ["share", vault]            mint authority = vault
//!   vault tokens  ["vault_tokens", vault]     authority = vault (liquid funds, used for withdrawals)
//!   UserPosition  ["user", vault, user]
//!   Strategy      ["strategy", vault]         Raydium pool + position bookkeeping
//!   authority     ["authority", vault]        PDA without data: owns the strategy token accounts
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{
    self, Burn, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne");

pub const VAULT_SEED: &[u8] = b"vault";
pub const SHARE_SEED: &[u8] = b"share";
pub const VAULT_TOKENS_SEED: &[u8] = b"vault_tokens";
pub const USER_SEED: &[u8] = b"user";
pub const STRATEGY_SEED: &[u8] = b"strategy";
pub const AUTHORITY_SEED: &[u8] = b"authority";
pub const MAX_FEE_BPS: u16 = 1_000; // 10%
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Raydium CLMM program, account layouts and instruction discriminators (from its IDL).
pub mod raydium {
    use anchor_lang::prelude::*;

    #[cfg(not(feature = "mainnet"))]
    pub const CLMM_PROGRAM_ID: Pubkey = pubkey!("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH"); // devnet
    #[cfg(feature = "mainnet")]
    pub const CLMM_PROGRAM_ID: Pubkey = pubkey!("CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK");
    pub const MEMO_PROGRAM_ID: Pubkey = pubkey!("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

    pub const POOL_DISC: [u8; 8] = [247, 237, 227, 245, 215, 195, 222, 70];

    pub const IX_SWAP_V2: [u8; 8] = [43, 4, 237, 11, 26, 201, 30, 98];

    // PoolState (zero-copy, packed) byte offsets, including the 8-byte discriminator
    pub const POOL_AMM_CONFIG: usize = 9;
    pub const POOL_MINT_0: usize = 73;
    pub const POOL_MINT_1: usize = 105;
    pub const POOL_VAULT_0: usize = 137;
    pub const POOL_VAULT_1: usize = 169;
    pub const POOL_OBSERVATION: usize = 201;

    pub fn read_pubkey(data: &[u8], offset: usize) -> Pubkey {
        Pubkey::new_from_array(data[offset..offset + 32].try_into().unwrap())
    }
}

#[program]
pub mod week8_vault {
    use super::*;

    // ───────────────────────── week 8: skeleton ─────────────────────────

    /// Creates the vault settings account, the share-token mint and the vault token account.
    pub fn initialize_vault(ctx: Context<InitializeVault>, deposit_cap: u64, fee_bps: u16) -> Result<()> {
        require!(fee_bps <= MAX_FEE_BPS, VaultError::FeeTooHigh);

        let vault = &mut ctx.accounts.vault;
        vault.admin = ctx.accounts.admin.key();
        vault.underlying_mint = ctx.accounts.underlying_mint.key();
        vault.share_mint = ctx.accounts.share_mint.key();
        vault.vault_token_account = ctx.accounts.vault_token_account.key();
        vault.token_program = ctx.accounts.token_program.key();
        vault.deposit_cap = deposit_cap;
        vault.fee_bps = fee_bps;
        vault.total_deposited = 0;
        vault.total_shares = 0;
        vault.paused = false;
        vault.bump = ctx.bumps.vault;
        vault.share_mint_bump = ctx.bumps.share_mint;
        vault.vault_tokens_bump = ctx.bumps.vault_token_account;

        msg!(
            "Vault initialized: underlying={} share_mint={} cap={} fee_bps={}",
            vault.underlying_mint,
            vault.share_mint,
            deposit_cap,
            fee_bps
        );
        Ok(())
    }

    /// Admin-only: change deposit cap, fee and pause flag.
    pub fn update_config(
        ctx: Context<UpdateConfig>,
        deposit_cap: Option<u64>,
        fee_bps: Option<u16>,
        paused: Option<bool>,
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        if let Some(cap) = deposit_cap {
            require!(cap >= vault.total_deposited, VaultError::CapBelowDeposits);
            vault.deposit_cap = cap;
        }
        if let Some(fee) = fee_bps {
            require!(fee <= MAX_FEE_BPS, VaultError::FeeTooHigh);
            vault.fee_bps = fee;
        }
        if let Some(p) = paused {
            vault.paused = p;
        }
        msg!(
            "Config updated: cap={} fee_bps={} paused={}",
            vault.deposit_cap,
            vault.fee_bps,
            vault.paused
        );
        Ok(())
    }

    /// Creates the user's position PDA in this vault (one per wallet).
    pub fn open_position(ctx: Context<OpenPosition>) -> Result<()> {
        let position = &mut ctx.accounts.position;
        position.owner = ctx.accounts.user.key();
        position.vault = ctx.accounts.vault.key();
        position.deposited = 0;
        position.shares = 0;
        position.created_at = Clock::get()?.unix_timestamp;
        position.bump = ctx.bumps.position;
        msg!("Position opened: user={} vault={}", position.owner, position.vault);
        Ok(())
    }

    /// Closes an empty position and returns the rent to the user.
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        require!(ctx.accounts.position.shares == 0, VaultError::PositionNotEmpty);
        msg!("Position closed");
        Ok(())
    }

    // ───────────────────────── week 9: deposit ─────────────────────────

    /// User sends `amount` of the underlying token and receives share tokens.
    /// shares = (amount − fee) × total_shares / total_assets   (1:1 for the first deposit)
    /// The fee stays in the vault, so it raises the value of every existing share.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);
        let vault = &ctx.accounts.vault;
        require!(!vault.paused, VaultError::VaultPaused);

        let new_total = vault
            .total_deposited
            .checked_add(amount)
            .ok_or(VaultError::MathOverflow)?;
        require!(new_total <= vault.deposit_cap, VaultError::CapExceeded);

        let fee = (amount as u128 * vault.fee_bps as u128 / BPS_DENOMINATOR) as u64;
        let net = amount - fee;
        let shares = shares_for_amount(net, vault.total_deposited, vault.total_shares)?;
        require!(shares > 0, VaultError::ZeroShares);

        // 1. user -> vault (signed by the user)
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.user_token_account.to_account_info(),
                    mint: ctx.accounts.underlying_mint.to_account_info(),
                    to: ctx.accounts.vault_token_account.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.underlying_mint.decimals,
        )?;

        // 2. mint share tokens to the user (signed by the vault PDA = mint authority)
        let mint_key = vault.underlying_mint;
        let seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), &[vault.bump]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                MintTo {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    to: ctx.accounts.user_share_account.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[seeds],
            ),
            shares,
        )?;

        // 3. bookkeeping
        let vault = &mut ctx.accounts.vault;
        vault.total_deposited = new_total;
        vault.total_shares = vault.total_shares.checked_add(shares).ok_or(VaultError::MathOverflow)?;

        let position = &mut ctx.accounts.position;
        if position.owner == Pubkey::default() {
            position.owner = ctx.accounts.user.key();
            position.vault = vault.key();
            position.created_at = Clock::get()?.unix_timestamp;
            position.bump = ctx.bumps.position;
        }
        position.deposited = position.deposited.checked_add(amount).ok_or(VaultError::MathOverflow)?;
        position.shares = position.shares.checked_add(shares).ok_or(VaultError::MathOverflow)?;

        emit!(DepositEvent {
            user: ctx.accounts.user.key(),
            amount,
            fee,
            shares,
            total_deposited: vault.total_deposited,
            total_shares: vault.total_shares,
        });
        msg!("Deposit: amount={} fee={} shares={}", amount, fee, shares);
        Ok(())
    }

    // ───────────────────────── week 10: withdraw ─────────────────────────

    /// Burns `shares` and returns amount = shares × total_assets / total_shares.
    /// The token transfer out of the vault is a CPI into the token program signed by the vault PDA.
    pub fn withdraw(ctx: Context<Withdraw>, shares: u64) -> Result<()> {
        require!(shares > 0, VaultError::ZeroAmount);
        let vault = &ctx.accounts.vault;
        let amount = amount_for_shares(shares, vault.total_deposited, vault.total_shares)?;
        require!(amount > 0, VaultError::ZeroAmount);
        require!(
            ctx.accounts.vault_token_account.amount >= amount,
            VaultError::InsufficientLiquidity
        );

        // 1. burn the user's shares (signed by the user)
        token_interface::burn(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                Burn {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    from: ctx.accounts.user_share_account.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            shares,
        )?;

        // 2. vault -> user, signed by the vault PDA
        let mint_key = vault.underlying_mint;
        let seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), &[vault.bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault_token_account.to_account_info(),
                    mint: ctx.accounts.underlying_mint.to_account_info(),
                    to: ctx.accounts.user_token_account.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.underlying_mint.decimals,
        )?;

        // 3. bookkeeping
        let vault = &mut ctx.accounts.vault;
        vault.total_deposited = vault.total_deposited.checked_sub(amount).ok_or(VaultError::MathOverflow)?;
        vault.total_shares = vault.total_shares.checked_sub(shares).ok_or(VaultError::MathOverflow)?;

        let position = &mut ctx.accounts.position;
        if position.owner == Pubkey::default() {
            position.owner = ctx.accounts.user.key();
            position.vault = vault.key();
            position.created_at = Clock::get()?.unix_timestamp;
            position.bump = ctx.bumps.position;
        }
        // share tokens are transferable, so the position is informational: never underflow
        position.shares = position.shares.saturating_sub(shares);
        position.deposited = position.deposited.saturating_sub(amount);

        emit!(WithdrawEvent {
            user: ctx.accounts.user.key(),
            shares,
            amount,
            total_deposited: vault.total_deposited,
            total_shares: vault.total_shares,
        });
        msg!("Withdraw: shares={} amount={}", shares, amount);
        Ok(())
    }

    // ───────────────────────── weeks 12–13: Raydium strategy ─────────────────────────

    /// Admin: attach a Raydium CLMM pool that trades the underlying token.
    /// Creates the Strategy PDA and the authority's token accounts for both pool tokens.
    pub fn init_strategy(ctx: Context<InitStrategy>) -> Result<()> {
        let pool_info = ctx.accounts.pool_state.to_account_info();
        require_keys_eq!(*pool_info.owner, raydium::CLMM_PROGRAM_ID, VaultError::InvalidPool);
        let data = pool_info.try_borrow_data()?;
        require!(data.len() >= 1544 && data[..8] == raydium::POOL_DISC, VaultError::InvalidPool);

        let mint_0 = raydium::read_pubkey(&data, raydium::POOL_MINT_0);
        let mint_1 = raydium::read_pubkey(&data, raydium::POOL_MINT_1);
        require_keys_eq!(mint_0, ctx.accounts.mint_0.key(), VaultError::InvalidPool);
        require_keys_eq!(mint_1, ctx.accounts.mint_1.key(), VaultError::InvalidPool);
        let underlying = ctx.accounts.vault.underlying_mint;
        require!(underlying == mint_0 || underlying == mint_1, VaultError::PoolWithoutUnderlying);

        let s = &mut ctx.accounts.strategy;
        s.vault = ctx.accounts.vault.key();
        s.pool = pool_info.key();
        s.amm_config = raydium::read_pubkey(&data, raydium::POOL_AMM_CONFIG);
        s.mint_0 = mint_0;
        s.mint_1 = mint_1;
        s.pool_vault_0 = raydium::read_pubkey(&data, raydium::POOL_VAULT_0);
        s.pool_vault_1 = raydium::read_pubkey(&data, raydium::POOL_VAULT_1);
        s.observation = raydium::read_pubkey(&data, raydium::POOL_OBSERVATION);
        s.token_program_0 = ctx.accounts.token_program_0.key();
        s.token_program_1 = ctx.accounts.token_program_1.key();
        s.account_0 = ctx.accounts.account_0.key();
        s.account_1 = ctx.accounts.account_1.key();
        s.authority = ctx.accounts.authority.key();
        s.underlying_is_0 = underlying == mint_0;
        s.allocated = 0;
        s.position_nft_mint = Pubkey::default();
        s.tick_lower = 0;
        s.tick_upper = 0;
        s.liquidity = 0;
        s.swap_count = 0;
        s.rebalance_count = 0;
        s.bump = ctx.bumps.strategy;
        s.authority_bump = ctx.bumps.authority;
        msg!("Strategy attached: pool={} mint_0={} mint_1={}", s.pool, mint_0, mint_1);
        Ok(())
    }

    /// Admin: move `amount` of the underlying from the liquid vault account into the strategy.
    pub fn allocate(ctx: Context<Allocate>, amount: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);
        let vault = &ctx.accounts.vault;
        let mint_key = vault.underlying_mint;
        let seeds: &[&[u8]] = &[VAULT_SEED, mint_key.as_ref(), &[vault.bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault_token_account.to_account_info(),
                    mint: ctx.accounts.underlying_mint.to_account_info(),
                    to: ctx.accounts.strategy_underlying_account.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.underlying_mint.decimals,
        )?;
        let s = &mut ctx.accounts.strategy;
        s.allocated = s.allocated.checked_add(amount).ok_or(VaultError::MathOverflow)?;
        msg!("Allocated {} to strategy", amount);
        Ok(())
    }

    /// Admin: move `amount` of the underlying from the strategy back to the liquid vault account
    /// (so users can withdraw). Signed by the authority PDA.
    pub fn recall(ctx: Context<Recall>, amount: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);
        let vault_key = ctx.accounts.vault.key();
        let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[ctx.accounts.strategy.authority_bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.strategy_underlying_account.to_account_info(),
                    mint: ctx.accounts.underlying_mint.to_account_info(),
                    to: ctx.accounts.vault_token_account.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.underlying_mint.decimals,
        )?;
        let s = &mut ctx.accounts.strategy;
        s.allocated = s.allocated.saturating_sub(amount);
        msg!("Recalled {} from strategy", amount);
        Ok(())
    }

    /// Week 12. Admin: swap `amount_in` of one pool token for the other through Raydium CLMM.
    /// Fails unless at least `min_amount_out` arrives (slippage protection, checked twice:
    /// by Raydium via other_amount_threshold and by this program from the real balance change).
    /// remaining_accounts: [tick array bitmap extension, tick arrays in swap direction...]
    pub fn swap<'info>(
        ctx: Context<'info, Swap<'info>>,
        amount_in: u64,
        min_amount_out: u64,
        input_is_0: bool,
    ) -> Result<()> {
        require!(amount_in > 0, VaultError::ZeroAmount);
        let a = &ctx.accounts;
        let (input_acc, output_acc, input_vault, output_vault, input_mint, output_mint) = if input_is_0 {
            (&a.account_0, &a.account_1, &a.pool_vault_0, &a.pool_vault_1, &a.mint_0, &a.mint_1)
        } else {
            (&a.account_1, &a.account_0, &a.pool_vault_1, &a.pool_vault_0, &a.mint_1, &a.mint_0)
        };
        let out_before = output_acc.amount;

        let mut data = raydium::IX_SWAP_V2.to_vec();
        data.extend_from_slice(&amount_in.to_le_bytes());
        data.extend_from_slice(&min_amount_out.to_le_bytes());
        data.extend_from_slice(&0u128.to_le_bytes()); // no price limit
        data.push(1); // is_base_input = true (exact input)

        let mut metas = vec![
            AccountMeta::new_readonly(a.authority.key(), true),
            AccountMeta::new_readonly(a.amm_config.key(), false),
            AccountMeta::new(a.pool_state.key(), false),
            AccountMeta::new(input_acc.key(), false),
            AccountMeta::new(output_acc.key(), false),
            AccountMeta::new(input_vault.key(), false),
            AccountMeta::new(output_vault.key(), false),
            AccountMeta::new(a.observation_state.key(), false),
            AccountMeta::new_readonly(a.token_program.key(), false),
            AccountMeta::new_readonly(a.token_program_2022.key(), false),
            AccountMeta::new_readonly(a.memo_program.key(), false),
            AccountMeta::new_readonly(input_mint.key(), false),
            AccountMeta::new_readonly(output_mint.key(), false),
        ];
        let mut infos = vec![
            a.authority.to_account_info(),
            a.amm_config.to_account_info(),
            a.pool_state.to_account_info(),
            input_acc.to_account_info(),
            output_acc.to_account_info(),
            input_vault.to_account_info(),
            output_vault.to_account_info(),
            a.observation_state.to_account_info(),
            a.token_program.to_account_info(),
            a.token_program_2022.to_account_info(),
            a.memo_program.to_account_info(),
            input_mint.to_account_info(),
            output_mint.to_account_info(),
        ];
        append_remaining(&mut metas, &mut infos, ctx.remaining_accounts);
        infos.push(a.clmm_program.to_account_info());

        let vault_key = a.vault.key();
        let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[a.strategy.authority_bump]];
        invoke_signed(
            &Instruction { program_id: raydium::CLMM_PROGRAM_ID, accounts: metas, data },
            &infos,
            &[seeds],
        )?;

        let output_acc = if input_is_0 { &mut ctx.accounts.account_1 } else { &mut ctx.accounts.account_0 };
        output_acc.reload()?;
        let received = output_acc.amount.checked_sub(out_before).ok_or(VaultError::MathOverflow)?;
        require!(received >= min_amount_out, VaultError::SlippageExceeded);

        let s = &mut ctx.accounts.strategy;
        s.swap_count = s.swap_count.saturating_add(1);
        emit!(SwapEvent { input_is_0, amount_in, min_amount_out, amount_out: received });
        msg!("Swap: in={} out={} (min {})", amount_in, received, min_amount_out);
        Ok(())
    }
}

// ---------------- helpers ----------------

fn shares_for_amount(net: u64, total_assets: u64, total_shares: u64) -> Result<u64> {
    if total_shares == 0 || total_assets == 0 {
        return Ok(net);
    }
    let s = (net as u128)
        .checked_mul(total_shares as u128)
        .ok_or(VaultError::MathOverflow)?
        / total_assets as u128;
    u64::try_from(s).map_err(|_| VaultError::MathOverflow.into())
}

fn amount_for_shares(shares: u64, total_assets: u64, total_shares: u64) -> Result<u64> {
    require!(total_shares > 0, VaultError::ZeroShares);
    require!(shares <= total_shares, VaultError::InsufficientShares);
    let a = (shares as u128)
        .checked_mul(total_assets as u128)
        .ok_or(VaultError::MathOverflow)?
        / total_shares as u128;
    u64::try_from(a).map_err(|_| VaultError::MathOverflow.into())
}

fn append_remaining<'info>(
    metas: &mut Vec<AccountMeta>,
    infos: &mut Vec<AccountInfo<'info>>,
    remaining: &[AccountInfo<'info>],
) {
    for acc in remaining {
        metas.push(if acc.is_writable {
            AccountMeta::new(acc.key(), false)
        } else {
            AccountMeta::new_readonly(acc.key(), false)
        });
        infos.push(acc.clone());
    }
}

// ---------------- Accounts: weeks 8–10 ----------------

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(mint::token_program = token_program)]
    pub underlying_mint: InterfaceAccount<'info, Mint>,

    #[account(
        init,
        payer = admin,
        space = 8 + VaultConfig::INIT_SPACE,
        seeds = [VAULT_SEED, underlying_mint.key().as_ref()],
        bump
    )]
    pub vault: Account<'info, VaultConfig>,

    /// Share token: same decimals as the underlying, only the vault PDA can mint.
    #[account(
        init,
        payer = admin,
        seeds = [SHARE_SEED, vault.key().as_ref()],
        bump,
        mint::decimals = underlying_mint.decimals,
        mint::authority = vault,
        mint::freeze_authority = vault,
        mint::token_program = token_program
    )]
    pub share_mint: InterfaceAccount<'info, Mint>,

    /// Where deposited underlying tokens live; owned by the vault PDA.
    #[account(
        init,
        payer = admin,
        seeds = [VAULT_TOKENS_SEED, vault.key().as_ref()],
        bump,
        token::mint = underlying_mint,
        token::authority = vault,
        token::token_program = token_program
    )]
    pub vault_token_account: InterfaceAccount<'info, TokenAccount>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = admin @ VaultError::Unauthorized
    )]
    pub vault: Account<'info, VaultConfig>,
}

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        constraint = !vault.paused @ VaultError::VaultPaused
    )]
    pub vault: Account<'info, VaultConfig>,

    #[account(
        init,
        payer = user,
        space = 8 + UserPosition::INIT_SPACE,
        seeds = [USER_SEED, vault.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, UserPosition>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump
    )]
    pub vault: Account<'info, VaultConfig>,

    #[account(
        mut,
        seeds = [USER_SEED, vault.key().as_ref(), user.key().as_ref()],
        bump = position.bump,
        has_one = vault,
        constraint = position.owner == user.key() @ VaultError::Unauthorized,
        close = user
    )]
    pub position: Account<'info, UserPosition>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = underlying_mint,
        has_one = share_mint,
        has_one = vault_token_account,
        has_one = token_program
    )]
    pub vault: Box<Account<'info, VaultConfig>>,

    pub underlying_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(mut)]
    pub share_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(mut)]
    pub vault_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = underlying_mint,
        token::authority = user,
        token::token_program = token_program
    )]
    pub user_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = share_mint,
        associated_token::authority = user,
        associated_token::token_program = token_program
    )]
    pub user_share_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = user,
        space = 8 + UserPosition::INIT_SPACE,
        seeds = [USER_SEED, vault.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Box<Account<'info, UserPosition>>,

    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = underlying_mint,
        has_one = share_mint,
        has_one = vault_token_account,
        has_one = token_program
    )]
    pub vault: Box<Account<'info, VaultConfig>>,

    pub underlying_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(mut)]
    pub share_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(mut)]
    pub vault_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = underlying_mint,
        token::authority = user,
        token::token_program = token_program
    )]
    pub user_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = share_mint,
        token::authority = user,
        token::token_program = token_program
    )]
    pub user_share_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = user,
        space = 8 + UserPosition::INIT_SPACE,
        seeds = [USER_SEED, vault.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Box<Account<'info, UserPosition>>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

// ---------------- Accounts: strategy ----------------

#[derive(Accounts)]
pub struct InitStrategy<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = admin @ VaultError::Unauthorized
    )]
    pub vault: Box<Account<'info, VaultConfig>>,

    #[account(
        init,
        payer = admin,
        space = 8 + Strategy::INIT_SPACE,
        seeds = [STRATEGY_SEED, vault.key().as_ref()],
        bump
    )]
    pub strategy: Box<Account<'info, Strategy>>,

    /// CHECK: PDA without data; signs for the strategy via seeds
    #[account(seeds = [AUTHORITY_SEED, vault.key().as_ref()], bump)]
    pub authority: UncheckedAccount<'info>,

    /// CHECK: Raydium CLMM PoolState, validated in the handler (owner + discriminator + mints)
    pub pool_state: UncheckedAccount<'info>,

    #[account(mint::token_program = token_program_0)]
    pub mint_0: Box<InterfaceAccount<'info, Mint>>,
    #[account(mint::token_program = token_program_1)]
    pub mint_1: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = mint_0,
        associated_token::authority = authority,
        associated_token::token_program = token_program_0
    )]
    pub account_0: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = mint_1,
        associated_token::authority = authority,
        associated_token::token_program = token_program_1
    )]
    pub account_1: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program_0: Interface<'info, TokenInterface>,
    pub token_program_1: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Allocate<'info> {
    pub admin: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = admin @ VaultError::Unauthorized,
        has_one = underlying_mint,
        has_one = vault_token_account,
        has_one = token_program
    )]
    pub vault: Box<Account<'info, VaultConfig>>,

    #[account(mut, seeds = [STRATEGY_SEED, vault.key().as_ref()], bump = strategy.bump)]
    pub strategy: Box<Account<'info, Strategy>>,

    pub underlying_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(mut)]
    pub vault_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = strategy_underlying_account.key()
            == if strategy.underlying_is_0 { strategy.account_0 } else { strategy.account_1 }
            @ VaultError::InvalidStrategyAccount
    )]
    pub strategy_underlying_account: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct Recall<'info> {
    pub admin: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = admin @ VaultError::Unauthorized,
        has_one = underlying_mint,
        has_one = vault_token_account,
        has_one = token_program
    )]
    pub vault: Box<Account<'info, VaultConfig>>,

    #[account(mut, seeds = [STRATEGY_SEED, vault.key().as_ref()], bump = strategy.bump, has_one = authority)]
    pub strategy: Box<Account<'info, Strategy>>,

    /// CHECK: authority PDA, checked via has_one on strategy
    pub authority: UncheckedAccount<'info>,

    pub underlying_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(mut)]
    pub vault_token_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        mut,
        constraint = strategy_underlying_account.key()
            == if strategy.underlying_is_0 { strategy.account_0 } else { strategy.account_1 }
            @ VaultError::InvalidStrategyAccount
    )]
    pub strategy_underlying_account: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct Swap<'info> {
    pub admin: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault.underlying_mint.as_ref()],
        bump = vault.bump,
        has_one = admin @ VaultError::Unauthorized
    )]
    pub vault: Box<Account<'info, VaultConfig>>,

    #[account(
        mut,
        seeds = [STRATEGY_SEED, vault.key().as_ref()],
        bump = strategy.bump,
        has_one = authority,
        has_one = amm_config,
        constraint = strategy.pool == pool_state.key() @ VaultError::InvalidPool,
        constraint = strategy.account_0 == account_0.key() @ VaultError::InvalidStrategyAccount,
        constraint = strategy.account_1 == account_1.key() @ VaultError::InvalidStrategyAccount,
        constraint = strategy.pool_vault_0 == pool_vault_0.key() @ VaultError::InvalidPool,
        constraint = strategy.pool_vault_1 == pool_vault_1.key() @ VaultError::InvalidPool,
        constraint = strategy.observation == observation_state.key() @ VaultError::InvalidPool,
        constraint = strategy.mint_0 == mint_0.key() @ VaultError::InvalidPool,
        constraint = strategy.mint_1 == mint_1.key() @ VaultError::InvalidPool
    )]
    pub strategy: Box<Account<'info, Strategy>>,

    /// CHECK: authority PDA (has_one on strategy)
    pub authority: UncheckedAccount<'info>,

    /// CHECK: Raydium CLMM program
    #[account(address = raydium::CLMM_PROGRAM_ID)]
    pub clmm_program: UncheckedAccount<'info>,
    /// CHECK: checked against strategy
    pub amm_config: UncheckedAccount<'info>,
    /// CHECK: checked against strategy
    #[account(mut)]
    pub pool_state: UncheckedAccount<'info>,

    #[account(mut)]
    pub account_0: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub account_1: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: checked against strategy
    #[account(mut)]
    pub pool_vault_0: UncheckedAccount<'info>,
    /// CHECK: checked against strategy
    #[account(mut)]
    pub pool_vault_1: UncheckedAccount<'info>,
    /// CHECK: checked against strategy
    #[account(mut)]
    pub observation_state: UncheckedAccount<'info>,

    /// CHECK: SPL Token program
    #[account(address = anchor_spl::token::ID)]
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: Token-2022 program
    #[account(address = anchor_spl::token_2022::ID)]
    pub token_program_2022: UncheckedAccount<'info>,
    /// CHECK: SPL Memo program
    #[account(address = raydium::MEMO_PROGRAM_ID)]
    pub memo_program: UncheckedAccount<'info>,

    /// CHECK: checked against strategy
    pub mint_0: UncheckedAccount<'info>,
    /// CHECK: checked against strategy
    pub mint_1: UncheckedAccount<'info>,
}

// ---------------- State ----------------

#[account]
#[derive(InitSpace)]
pub struct VaultConfig {
    pub admin: Pubkey,
    pub underlying_mint: Pubkey,
    pub share_mint: Pubkey,
    pub vault_token_account: Pubkey,
    pub token_program: Pubkey,
    pub deposit_cap: u64,
    pub total_deposited: u64,
    pub total_shares: u64,
    pub fee_bps: u16,
    pub paused: bool,
    pub bump: u8,
    pub share_mint_bump: u8,
    pub vault_tokens_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct UserPosition {
    pub owner: Pubkey,
    pub vault: Pubkey,
    pub deposited: u64,
    pub shares: u64,
    pub created_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Strategy {
    pub vault: Pubkey,
    pub pool: Pubkey,
    pub amm_config: Pubkey,
    pub mint_0: Pubkey,
    pub mint_1: Pubkey,
    pub pool_vault_0: Pubkey,
    pub pool_vault_1: Pubkey,
    pub observation: Pubkey,
    pub token_program_0: Pubkey,
    pub token_program_1: Pubkey,
    /// authority's token account for mint_0 / mint_1
    pub account_0: Pubkey,
    pub account_1: Pubkey,
    pub authority: Pubkey,
    pub underlying_is_0: bool,
    /// underlying moved from the vault into the strategy (net of recalls)
    pub allocated: u64,
    /// current Raydium position (default = none)
    pub position_nft_mint: Pubkey,
    pub tick_lower: i32,
    pub tick_upper: i32,
    pub liquidity: u128,
    pub swap_count: u32,
    pub rebalance_count: u32,
    pub bump: u8,
    pub authority_bump: u8,
}

// ---------------- Events ----------------

#[event]
pub struct DepositEvent {
    pub user: Pubkey,
    pub amount: u64,
    pub fee: u64,
    pub shares: u64,
    pub total_deposited: u64,
    pub total_shares: u64,
}

#[event]
pub struct WithdrawEvent {
    pub user: Pubkey,
    pub shares: u64,
    pub amount: u64,
    pub total_deposited: u64,
    pub total_shares: u64,
}

#[event]
pub struct SwapEvent {
    pub input_is_0: bool,
    pub amount_in: u64,
    pub min_amount_out: u64,
    pub amount_out: u64,
}

// ---------------- Errors ----------------

#[error_code]
pub enum VaultError {
    #[msg("Only the vault admin can do this")]
    Unauthorized,
    #[msg("Fee is above the 10% maximum")]
    FeeTooHigh,
    #[msg("Deposit cap cannot be below current deposits")]
    CapBelowDeposits,
    #[msg("Vault is paused")]
    VaultPaused,
    #[msg("Position still holds shares")]
    PositionNotEmpty,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Deposit would exceed the vault cap")]
    CapExceeded,
    #[msg("Amount is too small to mint any shares")]
    ZeroShares,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Not enough liquid tokens in the vault; the admin must recall funds from the strategy")]
    InsufficientLiquidity,
    #[msg("Account is not the expected Raydium CLMM pool")]
    InvalidPool,
    #[msg("The pool does not trade the vault's underlying token")]
    PoolWithoutUnderlying,
    #[msg("Account is not the strategy's token account")]
    InvalidStrategyAccount,
    #[msg("Received less than the minimum amount (slippage)")]
    SlippageExceeded,
    #[msg("The strategy already has an open CLMM position")]
    PositionAlreadyOpen,
    #[msg("The strategy has no open CLMM position")]
    NoOpenPosition,
    #[msg("Account is not the strategy's CLMM position")]
    InvalidPosition,
    #[msg("Lower tick must be below upper tick")]
    InvalidRange,
    #[msg("Not enough share tokens to burn")]
    InsufficientShares,
}
