import { resolutionOf } from '../../src/payments/domain/payment';

describe('the resolution of a payment outcome', () => {
  it('confirms an approval', () => {
    expect(resolutionOf('APPROVED')).toEqual({ status: 'CONFIRMED' });
  });

  it('cancels a Payment decline with its reason', () => {
    expect(resolutionOf('DECLINED')).toEqual({ status: 'CANCELLED', reason: 'PAYMENT_DECLINED' });
  });
});
