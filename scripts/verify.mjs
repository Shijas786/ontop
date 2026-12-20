import assert from 'node:assert/strict'
import { verify, tryPayCut } from '../web/verify.js'
import deployment from '../web/bsc.json' with { type: 'json' }

for (const [i, example] of deployment.jobs.entries()) {
  const result = await verify(example, process.env.RPC)
  assert.equal(result.stage, [5, 6, 7][i])
  console.log(['Verified', 'Withheld', 'Ineligible'][i], result)
}
await assert.rejects(
  verify({ ...deployment.jobs[0], finalize: deployment.jobs[1].finalize }, process.env.RPC),
  /does not match/,
)
console.log('Mismatched transaction rejected.')
console.log('Replacement offer blocked', await tryPayCut(process.env.RPC))
