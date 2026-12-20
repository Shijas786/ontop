import { JsonRpcProvider, Wallet, Contract, ContractFactory, parseUnits, keccak256 } from 'ethers'
import { node } from '@zama-fhe/sdk/node'
import { client, encrypt, reveal, privateAmounts, rpc } from '../web/protocol.js'
import artifact from '../out/Practice.sol/Practice.json' with { type: 'json' }
import assert from 'node:assert/strict'
const p = new JsonRpcProvider(process.env.RPC || rpc, 97, { batchMaxCount: 1, cacheTimeout: -1 })
p.pollingInterval = 950
const wallet = new Wallet(process.env.ONTOP_TEST_DEPLOYER, p)
const sdk = client(wallet, node())
const overrides = { gasPrice: 150000000n }
async function run() {
  assert.equal((await p.getNetwork()).chainId, 97n)
  let target = process.env.PRACTICE
  if (!target) {
    const c = await new ContractFactory(artifact.abi, artifact.bytecode.object, wallet).deploy(
      overrides,
    )
    await c.waitForDeployment()
    target = c.target
    console.log('Deployed', target, c.deploymentTransaction().hash)
  }
  const c = new Contract(target, artifact.abi, wallet)
  assert.equal(keccak256(await p.getCode(target)), keccak256(artifact.deployedBytecode.object))
  for (const [quote, low] of [
    [14, false],
    [14, true],
    [11, false],
  ]) {
    const { encryptedValues, inputProof } = await sdk.encrypt({
      contractAddress: target,
      userAddress: wallet.address,
      values: [12, quote].map((v) => ({ type: 'euint64', value: parseUnits(String(v), 6) })),
    })
    const tx = await c.lock(...encryptedValues, inputProof, overrides)
    await tx.wait()
    console.log('lock', tx.hash)
    const j = await c.rounds(wallet.address)
    const [valid, proof] = await reveal(sdk, j.eligible)
    assert.equal(valid, quote >= 12)
    if (!valid) {
      console.log('Below-floor offer rejected')
      continue
    }
    const pay = await c.acceptAndTip(
      ...(await encrypt(sdk, target, wallet.address, 3)),
      proof,
      low,
      overrides,
    )
    await pay.wait()
    console.log('pay', pay.hash)
    const result = await c.rounds(wallet.address)
    const [verified] = await reveal(sdk, result.verdict)
    assert.equal(verified, !low)
    const amounts = await privateAmounts(sdk, target, result, [
      'floor',
      'quote',
      'funded',
      'requested',
      'received',
      'paid',
    ])
    assert.deepEqual(amounts, {
      floor: 12000000n,
      quote: 14000000n,
      funded: 14000000n,
      requested: 3000000n,
      received: low ? 0n : 3000000n,
      paid: low ? 14000000n : 17000000n,
    })
    console.log('Practice payout verified', amounts.paid)
  }
}
run()
  .catch((e) => {
    console.error(
      e.shortMessage || e.message?.slice(0, 180),
      e.data?.slice?.(0, 100),
      e.info?.error?.message?.slice(0, 130),
    )
    process.exitCode = 1
  })
  .finally(async () => {
    await sdk.dispose()
    p.destroy()
    // The Node relayer may leave worker threads alive after disposal.
    process.exit(process.exitCode ?? 0)
  })
