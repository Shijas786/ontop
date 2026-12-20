# OnTop

**Did my tip increase the courier's pay?** OnTop gives the customer a receipt for that, without putting the courier's earnings on a public ledger.

[Try OnTop](https://shijas786.github.io/ontop/) · [Escrow source on Sourcify](https://repo.sourcify.dev/97/0x338f71f422e5e96DE501df8D4616D80c031091d9) · [BSC testnet deployment](https://testnet.bscscan.com/tx/0x32cfe296ef782acce960f745d8677127cc4852588c35a642b435cf8a74b8fe49)

Start with **Failed tip → Public → Verify on BSC**. The [tip transaction](https://testnet.bscscan.com/tx/0xa7c2215b044c1ba63dc144bcfa7d5113a5c5b82b915b45cc8f6be67ee48b88a9) succeeded. The customer had only $1 of mock funds, so a $3 confidential transfer moved **zero**. The courier still got the entire $14 offer. A receipt based only on transaction status would have lied.

| Testnet order | Offer | Tip requested → received | Courier payout | Signed result and transaction |
| --- | ---: | ---: | ---: | --- |
| Full tip | $14 | $3 → $3 | $17 | [Verified](https://testnet.bscscan.com/tx/0xb1165b1f9b40a33ffe2f41f7af7d2924258481e573170367af9864944d099598) |
| Failed tip | $14 | $3 → $0 | $14 | [Withheld](https://testnet.bscscan.com/tx/0xc207d024c967b5fe52efa4967137652e2d79d08f45d7911eaf9dceaac231daaa) |
| Low offer | $11 | Not opened | Not accepted | [Ineligible; refund](https://testnet.bscscan.com/tx/0x901ccf54d19eb21379d77261ca7b49103d959de64cadf20469966e2f418558e5) |

These are real testnet transactions with fictional, deliberately disclosed amounts. The public proof authenticates a **boolean**, not the displayed dollar figures. Switching roles in the walkthrough illustrates the different views; it doesn't grant decryption access.

## Why Zama FHE?

Ordinary escrow can lock an offer before the tip. Ordinary **public** escrow also tells everyone what the courier earns. [OnTop.sol](src/OnTop.sol) compares, adds and checks encrypted values against the amounts returned by the confidential token. Only eligibility and the receipt verdict are marked for public decryption.

1. A cooperative commits a positive, all-in minimum (including guaranteed bonuses) for a delivery ID before the platform quotes.
2. The platform submits one encrypted offer and funds it. Eligibility requires both `offer >= minimum` and `actual funding == offer`.
3. The courier can read the floor, quote and funding, then accept with a signed positive eligibility proof or decline and refund. After acceptance the platform cannot change the offer.
4. Only the designated customer can tip. The escrow pays the courier the actual funding plus the actual tip collected. A sum that would overflow is prevented before tip collection.
5. Anyone can finalize with Zama's signed verdict. The contract checks the signatures against the stored ciphertext handle.

```text
receipt = eligible
       && requested > 0
       && received == requested
       && paid == funded + received
```

The customer can decrypt the requested and received tip, not the offer or payout. The courier can decrypt the payout and infer the tip. The platform knows its own quote. The cooperative knows the policy it supplied.

**If someone disappears:** unaccepted funding can be refunded at expiry. After acceptance, base pay can be released at expiry without the customer. A delayed proof is not a failed transfer: retry finalization, not payment. Recovery after a negative verdict or base-only release sends at most the unpaid remainder. Refund recovery likewise uses the unreturned balance.

## Three ways to try it

- **No wallet:** verify any receipt, or choose **Play the platform**. This read-only call reuses the low offer input as the platform at the [acceptance block](https://testnet.bscscan.com/tx/0x7082f88aa83a4fab1c92599d0c2f0cc0c1d76d966252d165a3a88b694d15c138). The escrow rejects the replacement with `WrongStage()` before evaluating the input. No new transaction is sent.
- **One test wallet:** connect an injected EVM wallet with tBNB on chain 97 and choose **Practice with one wallet**. Try $12/$14/$3, then switch to the $1 customer balance, or offer $11. Reveal the amounts with a wallet signature. [Practice](https://repo.sourcify.dev/97/0xBF276dFcEBf322e1aAbd664a08b6bf6e7DDe5176) uses a test faucet and two transactions for an eligible round. It combines policy with offer, then acceptance with tipping. One signer controls the inputs and gets the mock payout. Only the latest round is resumable. **This is not a multi-party receipt.**
- **Four test wallets:** deploy the independent escrow as the cooperative, enter three distinct role addresses, set the minimum and copy the delivery link. Open it as platform, courier, then customer. Platform and customer need pre-funded cUSDCMock balances and time-limited operator permission. Check the escrow address and cooperative before approving; revoke access when finished. Refresh the order to see the next action.

## Verify from source

Use Node 22.12+ and npm. The verifier needs only a BSC testnet RPC, no signer or API key.

```sh
npm ci
npm run verify
npm test
npm run build
npm run dev
```

[The browser verifier](web/verify.js) checks chain 97, the pinned runtime hash, transaction, job, event, stage and Zama KMS signature. For the refund, the separate signed negative eligibility proof is in [the deployment manifest](web/bsc.json); a refund alone does not prove ineligibility. [The CLI](scripts/verify.mjs) also checks the earlier transactions in order, their senders, role assignments and input handles. It rejects mismatched finalization and tip transactions. Set `RPC` to a historical-state BSC testnet endpoint if the default cannot serve block 149645035.

The Foundry tests use local FHE mocks. To reproduce the live runs instead, use **dedicated testnet credentials only** through a secret manager. Both scripts spend tBNB and use mock assets with six decimals.

- [Independent replay](scripts/demo.mjs): after building, run `node scripts/demo.mjs` with `ONTOP_TEST_DEPLOYER` (funded cooperative private key) and `ONTOP_TEST_ROLES` (separate test mnemonic, indices 0–3: platform, courier, customer, low-balance customer). The script deploys, funds the roles, runs the three orders and checks wallet decryptions. Keep the ignored `demo.local.json` to resume interrupted steps.
- [Practice replay](scripts/practice.mjs): with only the test deployer key, run `PRACTICE=0xBF276dFcEBf322e1aAbd664a08b6bf6e7DDe5176 node scripts/practice.mjs`. Omitting `PRACTICE` deploys a new exercise.

## Boundaries

The escrow checks an agreed floor, not legal wage compliance, actual delivery, truthful job classification or off-platform deductions. It cannot stop a low initial quote that still meets the floor. Distinct addresses do not prove independent ownership. Addresses, timing, stages, ciphertext handles and public verdicts remain visible; repeated comparisons can leak information. Wrapping publishes amounts, so fund confidential balances in advance rather than wrapping the exact tip.

This is an unaudited BSC testnet prototype for the all-or-zero [cUSDCMock wrapper](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78). It depends on the token's returned transfer values, Zama's coprocessors and KMS, relayer availability, and the RPC used to read the chain. A production deployment needs independent policy governance, dispute resolution, a reviewed asset integration and an audit.
