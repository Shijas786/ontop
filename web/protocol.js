import { AbiCoder, Contract, parseUnits, ZeroHash } from 'ethers'
import { ZamaSDK, bscTestnet } from '@zama-fhe/sdk'
import { createConfig } from '@zama-fhe/sdk/ethers'

export const rpc = 'https://bsc-testnet-rpc.publicnode.com'
export const token = '0xbD875FBC6048461f703691793049Da082CeF9e78'
export const underlying = '0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc'
export const stages = [
  'Unknown',
  'Policy set',
  'Offer locked',
  'Accepted',
  'Proof pending',
  'Verified',
  'Withheld',
  'Refunded',
  'Base only',
]
export const wrapper = (signer) =>
  new Contract(
    token,
    [
      'function wrap(address,uint256)',
      'function setOperator(address,uint48)',
      'function isOperator(address,address) view returns (bool)',
    ],
    signer,
  )

export function client(signer, transport) {
  return new ZamaSDK(createConfig({ signer, chains: [bscTestnet], relayers: { 97: transport } }))
}

export async function encrypt(sdk, contractAddress, userAddress, amount) {
  const value = parseUnits(String(amount), 6)
  if (value < 0n || value >= 2n ** 64n) throw Error('Outside the allowed amount range.')
  const result = await sdk.encrypt({
    contractAddress,
    userAddress,
    values: [{ type: 'euint64', value }],
  })
  return [result.encryptedValues[0], result.inputProof]
}

export async function reveal(sdk, handle) {
  if (handle === ZeroHash) throw Error('Not ready yet.')
  const { abiEncodedClearValues, decryptionProof } = await sdk.decryption.decryptPublicValues([
    handle,
  ])
  return [AbiCoder.defaultAbiCoder().decode(['bool'], abiEncodedClearValues)[0], decryptionProof]
}

export async function privateAmounts(sdk, contractAddress, job, names) {
  const inputs = names.filter((key) => job[key] !== ZeroHash)
  const clear = await sdk.decryption.decryptValues(
    inputs.map((key) => ({ contractAddress, encryptedValue: job[key] })),
  )
  return Object.fromEntries(inputs.map((key) => [key, BigInt(clear[job[key]])]))
}
