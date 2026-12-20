import { AbiCoder, Contract, JsonRpcProvider, keccak256 } from 'ethers'
import abi from './abi.json' with { type: 'json' }
import deployment from './bsc.json' with { type: 'json' }

const kmsAddress = '0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB'
const kmsAbi = [
  'function verifyDecryptionEIP712KMSSignatures(bytes32[], bytes, bytes) returns (bool)',
]

function check(value) {
  if (!value) throw Error('Chain data does not match the receipt.')
}

// Replay at acceptance, before settlement. The contract must reject the
// second offer on stage alone, before inspecting any encrypted input.
export async function tryPayCut(endpoint = 'https://bsc-testnet-rpc.publicnode.com') {
  const provider = new JsonRpcProvider(endpoint, 97, { batchMaxCount: 1 })
  try {
    const escrow = new Contract(deployment.address, abi, provider)
    const [original, , lower] = deployment.jobs
    const [accepted, offer] = await Promise.all([
      provider.getTransactionReceipt(original.accept),
      provider.getTransaction(lower.offer),
    ])
    check(accepted?.status === 1 && accepted.to === deployment.address)
    const blockTag = accepted.blockNumber
    const [job, code] = await Promise.all([
      escrow.job(original.id, { blockTag }),
      provider.getCode(deployment.address, blockTag),
    ])
    check(keccak256(code) === deployment.runtimeHash && job.stage === 3n)
    check(offer?.to === deployment.address && offer.from === job.platform)
    const input = escrow.interface.decodeFunctionData('offer', offer.data)
    check(input.id === lower.id)
    try {
      await escrow.offer.staticCall(original.id, input.amount, input.proof, {
        from: job.platform,
        blockTag,
      })
    } catch (error) {
      if (error.revert?.signature !== 'WrongStage()') throw error
      return { block: blockTag, reason: error.revert.signature }
    }
    throw Error('Unexpectedly accepted a replacement offer.')
  } finally {
    provider.destroy()
  }
}

export async function verify(example, endpoint = 'https://bsc-testnet-rpc.publicnode.com') {
  const provider = new JsonRpcProvider(endpoint, 97, { batchMaxCount: 1 })
  try {
    const escrow = new Contract(deployment.address, abi, provider)
    const kms = new Contract(kmsAddress, kmsAbi, provider)
    const [chain, code, j, tx, receipt] = await Promise.all([
      provider.getNetwork(),
      provider.getCode(deployment.address),
      escrow.job(example.id),
      provider.getTransaction(example.finalize || example.refund),
      provider.getTransactionReceipt(example.finalize || example.refund),
    ])
    check(chain.chainId === 97n && keccak256(code) === deployment.runtimeHash)
    check(
      tx?.to === deployment.address && receipt?.status === 1 && tx.blockHash === receipt.blockHash,
    )
    const denied = j.stage === 7n
    const approved = j.stage === 5n
    check(denied || approved || j.stage === 6n)
    const args = escrow.interface.decodeFunctionData(denied ? 'refund' : 'finalize', tx.data)
    check(args.id === example.id)
    const handle = denied ? j.eligible : j.verdict
    const proof = denied ? example.rejectionProof : args.proof
    if (!denied) check(args.verified === approved)
    const event = receipt.logs
      .filter((log) => log.address === deployment.address)
      .map((log) => escrow.interface.parseLog(log))
      .find((event) => event?.name === (denied ? 'Refund' : 'Decision'))
    check(event?.args.id === example.id)
    if (!denied) check(event.args.verdict === handle && event.args.verified === approved)
    const encoded = AbiCoder.defaultAbiCoder().encode(['bool'], [approved])
    check(await kms.verifyDecryptionEIP712KMSSignatures.staticCall([handle], encoded, proof))
    return { stage: Number(j.stage), handle, block: receipt.blockNumber, hash: tx.hash }
  } finally {
    provider.destroy()
  }
}
