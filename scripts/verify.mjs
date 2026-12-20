import assert from 'node:assert/strict'
import { Contract, JsonRpcProvider } from 'ethers'
import abi from '../web/abi.json' with { type: 'json' }
import { rpc } from '../web/protocol.js'
import { verify, tryPayCut } from '../web/verify.js'
import deployment from '../web/bsc.json' with { type: 'json' }

async function verifyHistory(example) {
  const p = new JsonRpcProvider(process.env.RPC || rpc, 97, { batchMaxCount: 1 })
  try {
    const escrow = new Contract(deployment.address, abi, p)
    const job = await escrow.job(example.id)
    const steps = [
      ['open', deployment.cooperative, job.floor],
      ['offer', job.platform, job.quote],
    ]
    if (example.finalize) steps.push(['accept', job.courier], ['tip', job.customer, job.requested])
    const records = await Promise.all(
      steps.map(async ([name, sender, input]) => {
        const [tx, receipt] = await Promise.all([
          p.getTransaction(example[name]),
          p.getTransactionReceipt(example[name]),
        ])
        assert.equal(receipt.status, 1)
        assert.equal(receipt.blockHash, tx.blockHash)
        assert.equal(tx.from, sender)
        assert.equal(tx.to, deployment.address)
        const args = escrow.interface.decodeFunctionData(name, tx.data)
        assert.equal(args.id, example.id)
        if (input) assert.equal(args.minimum ?? args.amount, input)
        if (name === 'open') {
          for (const key of ['platform', 'customer', 'courier', 'deadline'])
            assert.equal(args[key], job[key])
        }
        return receipt.blockNumber
      }),
    )
    return records
  } finally {
    p.destroy()
  }
}

for (const [i, example] of deployment.jobs.entries()) {
  const result = await verify(example, process.env.RPC)
  assert.equal(result.stage, [5, 6, 7][i])
  const blocks = [...(await verifyHistory(example)), result.block]
  assert.ok(blocks.every((block, idx) => idx === 0 || block > blocks[idx - 1]))
  console.log(['Verified', 'Withheld', 'Ineligible'][i], result)
}
await assert.rejects(
  verify({ ...deployment.jobs[0], finalize: deployment.jobs[1].finalize }, process.env.RPC),
  /does not match/,
)
console.log('Mismatched transaction rejected.')
await assert.rejects(
  verifyHistory({ ...deployment.jobs[0], tip: deployment.jobs[1].tip }),
  assert.AssertionError,
)
console.log('Mismatched tip rejected.')
console.log('Replacement offer blocked', await tryPayCut(process.env.RPC))
