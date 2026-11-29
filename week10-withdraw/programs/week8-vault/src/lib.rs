//! Liquidity Vault (AlmaU Solana, weeks 8–10)
//!
//! Week 8  — skeleton: VaultConfig PDA, share mint PDA, vault token account PDA, UserPosition PDA
//! Week 9  — deposit: user sends the underlying token, receives share tokens (their part of the vault)
//! Week 10 — withdraw: share tokens are burned, the vault returns tokens via CPI signed by its PDA
//!
//! PDAs
//!   VaultConfig   ["vault", underlying_mint]
//!   share mint    ["share", vault]            mint authority = vault
//!   vault tokens  ["vault_tokens", vault]     authority = vault (liquid funds, used for withdrawals)
//!   UserPosition  ["user", vault, user]
use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{
    self, Burn, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked,
};

declare_id!("CrnPgu9bTk75BJTiPDJSG2qBnmSQwRTnJSrfy1KYBvne");

pub const VAULT_SEED: &[u8] = b"vault";
pub const SHARE_SEED: &[u8] = b"share";
pub const VAULT_TOKENS_SEED: &[u8] = b"vault_tokens";
pub const USER_SEED: &[u8] = b"user";
pub const MAX_FEE_BPS: u16 = 1_000; // 10%
pub const BPS_DENOMINATOR: u128 = 10_000;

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
    require!(shares <= total_shares, VaultError::MathOverflow);
    let a = (shares as u128)
        .checked_mul(total_assets as u128)
        .ok_or(VaultError::MathOverflow)?
        / total_shares as u128;
    u64::try_from(a).map_err(|_| VaultError::MathOverflow.into())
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
}
