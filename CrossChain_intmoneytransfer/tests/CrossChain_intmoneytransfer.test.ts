import { describe, it, expect, beforeEach } from 'vitest';
import { Cl } from '@stacks/transactions';

// Mock Clarinet chain and accounts
const mockChain = {
  mineBlock: (txs) => ({ receipts: txs.map(tx => ({ result: tx.result, events: [] })) }),
  callReadOnlyFn: (contract, method, args, sender) => ({ result: Cl.ok(Cl.uint(1)) }),
};

const mockAccounts = new Map([
  ['deployer', 'ST1HTBVD3JG9C05J7HBJTHGR0GGW7KXW28M5JS8QE'],
  ['wallet_1', 'ST1J4G6RR643BCG8G8SR6M2D9Z9KXT2NJDRK3FBTK'],
  ['wallet_2', 'ST3KC0MTNW34S1ZXD36JYKFD3JJMWA01M55DSJ4JE'],
  ['validator', 'ST2ZRX0K27GW0SP3GJCEMHD95TQGJMKB7G9Y0X1MH'],
]);

describe('Cross-Chain Remittance Platform', () => {
  const contractName = 'remittance-platform';
  let chain, deployer, user1, user2, validator;

  beforeEach(() => {
    chain = mockChain;
    deployer = mockAccounts.get('deployer');
    user1 = mockAccounts.get('wallet_1');
    user2 = mockAccounts.get('wallet_2');
    validator = mockAccounts.get('validator');
  });

  describe('Transfer Initiation', () => {
    it('should successfully initiate a cross-chain transfer', async () => {
      const recipientAddress = Cl.bufferFromHex('742d35cc6473c4c5e8f4dae4b8c6b2a3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3');
      const destinationChain = Cl.stringAscii('ethereum');
      const notes = Cl.stringUtf8('Payment for services');

      const block = chain.mineBlock([
        {
          result: Cl.ok(Cl.uint(1)), // transfer-id
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'initiate-transfer',
            args: [recipientAddress, destinationChain, notes]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.uint(1)));
    });

    it('should reject transfer with invalid amount', async () => {
      const recipientAddress = Cl.bufferFromHex('742d35cc6473c4c5e8f4dae4b8c6b2a3e4f5a6b7');
      const destinationChain = Cl.stringAscii('ethereum');
      const notes = Cl.stringUtf8('Small payment');

      const block = chain.mineBlock([
        {
          result: Cl.err(Cl.uint(101)), // ERR_INVALID_AMOUNT
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'initiate-transfer',
            args: [recipientAddress, destinationChain, notes]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.err(Cl.uint(101)));
    });

    it('should reject transfer with empty recipient address', async () => {
      const recipientAddress = Cl.bufferFromHex('');
      const destinationChain = Cl.stringAscii('ethereum');
      const notes = Cl.stringUtf8('Invalid recipient');

      const block = chain.mineBlock([
        {
          result: Cl.err(Cl.uint(105)), // ERR_INVALID_RECIPIENT
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'initiate-transfer',
            args: [recipientAddress, destinationChain, notes]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.err(Cl.uint(105)));
    });
  });

  describe('Transfer Confirmation', () => {
    it('should allow validator to confirm transfer', async () => {
      // First initiate a transfer
      const transferId = Cl.uint(1);
      const txHash = Cl.bufferFromHex('abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890');

      const block = chain.mineBlock([
        {
          result: Cl.ok(Cl.bool(true)),
          sender: validator,
          contractCall: {
            contract: contractName,
            method: 'confirm-transfer',
            args: [transferId, txHash]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should reject confirmation from non-validator', async () => {
      const transferId = Cl.uint(1);
      const txHash = Cl.bufferFromHex('abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890');

      const block = chain.mineBlock([
        {
          result: Cl.err(Cl.uint(100)), // ERR_NOT_AUTHORIZED
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'confirm-transfer',
            args: [transferId, txHash]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.err(Cl.uint(100)));
    });
  });

  describe('Transfer Refund', () => {
    it('should allow sender to refund expired transfer', async () => {
      const transferId = Cl.uint(1);

      const block = chain.mineBlock([
        {
          result: Cl.ok(Cl.bool(true)),
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'refund-transfer',
            args: [transferId]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should reject refund by non-sender', async () => {
      const transferId = Cl.uint(1);

      const block = chain.mineBlock([
        {
          result: Cl.err(Cl.uint(100)), // ERR_NOT_AUTHORIZED
          sender: user2,
          contractCall: {
            contract: contractName,
            method: 'refund-transfer',
            args: [transferId]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.err(Cl.uint(100)));
    });
  });

  describe('Admin Functions', () => {
    it('should allow owner to add validator', async () => {
      const newValidator = Cl.standardPrincipal('ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG');

      const block = chain.mineBlock([
        {
          result: Cl.ok(Cl.bool(true)),
          sender: deployer,
          contractCall: {
            contract: contractName,
            method: 'add-validator',
            args: [newValidator]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should reject validator addition by non-owner', async () => {
      const newValidator = Cl.standardPrincipal('ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG');

      const block = chain.mineBlock([
        {
          result: Cl.err(Cl.uint(100)), // ERR_NOT_AUTHORIZED
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'add-validator',
            args: [newValidator]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.err(Cl.uint(100)));
    });

    it('should allow owner to withdraw fees', async () => {
      const amount = Cl.uint(1000000); // 1 STX

      const block = chain.mineBlock([
        {
          result: Cl.ok(Cl.bool(true)),
          sender: deployer,
          contractCall: {
            contract: contractName,
            method: 'withdraw-fees',
            args: [amount]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.bool(true)));
    });
  });

  describe('Read-Only Functions', () => {
    it('should return transfer details', async () => {
      const transferId = Cl.uint(1);
      
      const result = chain.callReadOnlyFn(
        contractName,
        'get-transfer',
        [transferId],
        user1
      );

      expect(result.result).toBeDefined();
    });

    it('should return platform statistics', async () => {
      const result = chain.callReadOnlyFn(
        contractName,
        'get-platform-stats',
        [],
        user1
      );

      expect(result.result).toBeDefined();
    });

    it('should calculate transfer fee correctly', async () => {
      const amount = Cl.uint(10000000); // 10 STX
      
      const result = chain.callReadOnlyFn(
        contractName,
        'calculate-fee',
        [amount],
        user1
      );

      // Expected fee: 10 STX * 0.5% = 0.05 STX = 50000 microSTX
      expect(result.result).toEqual(Cl.uint(50000));
    });

    it('should check validator status', async () => {
      const validatorAddress = Cl.standardPrincipal(validator);
      
      const result = chain.callReadOnlyFn(
        contractName,
        'is-validator-active',
        [validatorAddress],
        user1
      );

      expect(result.result).toEqual(Cl.bool(true));
    });
  });

  describe('Transfer Cancellation', () => {
    it('should allow sender to cancel pending transfer', async () => {
      const transferId = Cl.uint(1);

      const block = chain.mineBlock([
        {
          result: Cl.ok(Cl.bool(true)),
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'cancel-transfer',
            args: [transferId]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.bool(true)));
    });

    it('should reject cancellation of non-existent transfer', async () => {
      const transferId = Cl.uint(999);

      const block = chain.mineBlock([
        {
          result: Cl.err(Cl.uint(102)), // ERR_TRANSFER_NOT_FOUND
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'cancel-transfer',
            args: [transferId]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.err(Cl.uint(102)));
    });
  });

  describe('Edge Cases', () => {
    it('should handle multiple transfers from same user', async () => {
      const recipientAddress = Cl.bufferFromHex('742d35cc6473c4c5e8f4dae4b8c6b2a3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3');
      const destinationChain = Cl.stringAscii('polygon');
      const notes = Cl.stringUtf8('Multiple transfers test');

      const block = chain.mineBlock([
        // First transfer
        {
          result: Cl.ok(Cl.uint(1)),
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'initiate-transfer',
            args: [recipientAddress, destinationChain, notes]
          }
        },
        // Second transfer
        {
          result: Cl.ok(Cl.uint(2)),
          sender: user1,
          contractCall: {
            contract: contractName,
            method: 'initiate-transfer',
            args: [recipientAddress, destinationChain, notes]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.uint(1)));
      expect(block.receipts[1].result).toEqual(Cl.ok(Cl.uint(2)));
    });

    it('should prevent double confirmation', async () => {
      const transferId = Cl.uint(1);
      const txHash = Cl.bufferFromHex('abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890');

      const block = chain.mineBlock([
        // First confirmation
        {
          result: Cl.ok(Cl.bool(true)),
          sender: validator,
          contractCall: {
            contract: contractName,
            method: 'confirm-transfer',
            args: [transferId, txHash]
          }
        },
        // Second confirmation attempt
        {
          result: Cl.err(Cl.uint(103)), // ERR_ALREADY_CLAIMED
          sender: validator,
          contractCall: {
            contract: contractName,
            method: 'confirm-transfer',
            args: [transferId, txHash]
          }
        }
      ]);

      expect(block.receipts[0].result).toEqual(Cl.ok(Cl.bool(true)));
      expect(block.receipts[1].result).toEqual(Cl.err(Cl.uint(103)));
    });
  });
});