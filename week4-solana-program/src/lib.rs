use solana_program::{
    account_info::AccountInfo, entrypoint, entrypoint::ProgramResult, msg, pubkey::Pubkey,
};

entrypoint!(process_instruction);

pub fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    instruction_data: &[u8],
) -> ProgramResult {
    msg!("Hello from AlmaU Solana Week 4!");
    msg!("Program id: {}", program_id);
    msg!("Accounts passed: {}", accounts.len());
    if let Some(signer) = accounts.first() {
        msg!("Caller: {} (signer: {})", signer.key, signer.is_signer);
    }
    match std::str::from_utf8(instruction_data) {
        Ok(text) => msg!("Instruction data (utf8): {}", text),
        Err(_) => msg!("Instruction data ({} bytes)", instruction_data.len()),
    }
    Ok(())
}
