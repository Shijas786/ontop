// Dedicated test wallets only. Rerun with the same state file to resume after a relayer timeout.
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import {
  JsonRpcProvider,
  Wallet,
  HDNodeWallet,
  Contract,
  ContractFactory,
  id,
  parseEther,
  keccak256,
} from 'ethers'
import { node } from '@zama-fhe/sdk/node'
import {
  rpc,
  wrapper,
  underlying,
  token,
  client,
  encrypt,
  reveal,
  privateAmounts,
} from '../web/protocol.js'

const file = process.env.STATE || 'demo.local.json'
const data = existsSync(file) ? JSON.parse(readFileSync(file)) : { jobs: [], tx: {} }
const save = () => writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
const artifact = JSON.parse(readFileSync('out/OnTop.sol/OnTop.json'))
const provider = new JsonRpcProvider(process.env.RPC || rpc, 97, {
  batchMaxCount: 1,
  cacheTimeout: -1,
})
provider.pollingInterval = 800
const admin = new Wallet(process.env.ONTOP_TEST_DEPLOYER, provider)
const [platform, courier, buyer, low] = [0, 1, 2, 3].map((i) =>
  HDNodeWallet.fromPhrase(process.env.ONTOP_TEST_ROLES, '', "m/44'/60'/0'/0/" + i).connect(
    provider,
  ),
)
const overrides = { gasPrice: 150000000n }
const sdk = client(admin, node())

async function send(label, submit) {
  if (!data.tx[label]) {
    const tx = await submit()
    data.tx[label] = tx.hash
    save()
  }
  const hash = data.tx[label]
  const mined = await provider.waitForTransaction(hash, 1, 75000)
  if (!mined?.status) throw Error(label + ' failed: ' + hash)
  console.log(label, hash)
  return mined
}

async function run() {
  assert.equal((await provider.getNetwork()).chainId, 97n)
  const factory = new ContractFactory(artifact.abi, artifact.bytecode.object, admin)
  const deployment = await send('deploy', async () =>
    (await factory.deploy(overrides)).deploymentTransaction(),
  )
  data.address = deployment.contractAddress
  data.block = deployment.blockNumber
  data.chainId = 97
  data.runtimeHash = keccak256(await provider.getCode(data.address))
  data.cooperative = admin.address
  data.token = token
  save()
  console.log('Escrow:', data.address)
  const esc = new Contract(data.address, artifact.abi, admin)
  assert.equal(await esc.cooperative(), admin.address)
  assert.equal(await esc.token(), token)
  const input = (who, n) => encrypt(sdk, data.address, who.address, n)
  const expiry = Math.floor(Date.now() / 1000) + 86400
  for (const [who, amount] of [
    [platform, 131],
    [buyer, 43],
    [low, 1],
    [courier, 0],
  ]) {
    const sendOnce = (label, fn) => send(who.address + ':' + label, fn)
    await sendOnce('gas', () =>
      admin.sendTransaction({ to: who.address, value: parseEther('0.006'), ...overrides }),
    )
    if (!amount) continue
    const usdc = new Contract(
      underlying,
      ['function mint(address,uint256)', 'function approve(address,uint256)'],
      who,
    )
    const n = BigInt(amount) * 1000000n
    await sendOnce('mint', () => usdc.mint(who.address, n, overrides))
    await sendOnce('approve', () => usdc.approve(token, n, overrides))
    await sendOnce('wrap', () => wrapper(who).wrap(who.address, n, overrides))
    await sendOnce('operator', () => wrapper(who).setOperator(data.address, expiry, overrides))
  }
  for (const [i, customer, quote] of [
    [0, buyer, 14],
    [1, low, 14],
    [2, buyer, 11],
  ]) {
    const jobId = id(data.address + ':' + i)
    const example = (data.jobs[i] ??= { id: jobId })
    const write = async (name, fn) => {
      example[name] = (await send(i + ':' + name, fn)).hash
      save()
    }
    await write('open', async () =>
      esc.open(
        jobId,
        platform.address,
        courier.address,
        customer.address,
        expiry,
        ...(await input(admin, 12)),
        overrides,
      ),
    )
    await write('offer', async () =>
      esc.connect(platform).offer(jobId, ...(await input(platform, quote)), overrides),
    )
    const j = await esc.job(jobId)
    const [eligible, proof] = await reveal(sdk, j.eligible)
    assert.equal(eligible, i !== 2)
    if (!eligible) {
      example.rejectionProof = proof
      await write('refund', () => esc.connect(courier).refund(jobId, overrides))
      continue
    }
    await write('accept', () => esc.connect(courier).accept(jobId, proof, overrides))
    await write('tip', async () =>
      esc.connect(customer).tip(jobId, ...(await input(customer, 3)), overrides),
    )
    const record = await esc.job(jobId)
    const [verified, signature] = await reveal(sdk, record.verdict)
    assert.equal(verified, i === 0)
    await write('finalize', () => esc.finalize(jobId, verified, signature, overrides))
    const amounts = async (wallet, fields) =>
      privateAmounts(client(wallet, node()), data.address, record, fields)
    const pay = await amounts(courier, ['floor', 'quote', 'funded', 'paid'])
    const debit = await amounts(customer, ['requested', 'received'])
    assert.deepEqual(pay, {
      floor: 12000000n,
      quote: 14000000n,
      funded: 14000000n,
      paid: i ? 14000000n : 17000000n,
    })
    assert.deepEqual(debit, { requested: 3000000n, received: i ? 0n : 3000000n })
    console.log('Role-gated decryptions match the fixture', i)
  }
}

run()
  .catch((error) => {
    for (let e = error; e; e = e.cause) console.error((e.shortMessage || e.message)?.slice(0, 300))
    process.exitCode = 1
  })
  .finally(() => provider.destroy())
