
export const Week6ProfileErrorCode = {
  EmptyUsername: 6000,
  UsernameTooLong: 6001,
  BioTooLong: 6002,
  NotOwner: 6003
};

export type Week6ProfileErrorName = keyof typeof Week6ProfileErrorCode;
