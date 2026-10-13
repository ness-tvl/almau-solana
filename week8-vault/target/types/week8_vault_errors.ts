
export const Week8VaultErrorCode = {
  Unauthorized: 6000,
  FeeTooHigh: 6001,
  CapBelowDeposits: 6002,
  VaultPaused: 6003,
  PositionNotEmpty: 6004
};

export type Week8VaultErrorName = keyof typeof Week8VaultErrorCode;
