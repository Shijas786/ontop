import {
  BrowserProvider,
  Contract,
  ContractFactory,
  formatUnits,
  hexlify,
  isHexString,
  getAddress,
  randomBytes,
  ZeroHash,
  zeroPadValue,
  parseUnits,
} from 'ethers'
import { web } from '@zama-fhe/sdk/web'
import { practice } from './practice.js'
import {
  client,
  encrypt,
  reveal,
  privateAmounts,
  wrapper,
  token,
  underlying,
  stages,
} from './protocol.js'
import { bytecode, deployedBytecode } from '../out/OnTop.sol/OnTop.json'
import abi from './abi.json' with { type: 'json' }
import data from './bsc.json' with { type: 'json' }

const field = (key, title, placeholder = '0.00') =>
  `<label for="${key}">${title}</label><input autocomplete="off" id="${key}" placeholder="${placeholder}">`
const action = (key, title, main = false) =>
  `<button id="${key}" class="${main ? 'primary' : ''}">${title}</button>`
const explorer = 'https://testnet.bscscan.com/'
const money = (value) => '$' + formatUnits(value, 6)
const link = (path, caption) =>
  `<a href="${explorer + path}" target="_blank" rel="noopener">${caption} ↗</a>`

// A linked deployment must match the local build byte for byte except for
// the cooperative immutable, which is shown to the signer before any writes.
async function authenticate(contract, provider) {
  const authority = getAddress(await contract.cooperative())
  let expected = deployedBytecode.object
  for (const { start, length } of Object.values(deployedBytecode.immutableReferences).flat()) {
    const offset = start * 2 + 2
    expected =
      expected.slice(0, offset) +
      zeroPadValue(authority, length).slice(2) +
      expected.slice(offset + length * 2)
  }
  if ((await provider.getCode(contract.target)).toLowerCase() !== expected.toLowerCase())
    throw Error('Not the expected OnTop deployment. No access granted.')
  return authority
}

export function workspace(panel) {
  const wallet = window.ethereum
  let sdk,
    signer,
    user,
    contract,
    provider,
    active = true,
    id,
    version = 0
  const find = (key) => panel.querySelector('#' + key)
  const value = (key) => find(key).value.trim()
  const set = (text) => {
    if (active && find('status')) find('status').textContent = text
  }
  function page(html) {
    if (!active) return
    panel.innerHTML =
      '<label>Live · BSC testnet only</label>' + html + '<div role="status" id="status"></div>'
    panel.parentElement.scrollTop = 0
  }
  function on(key, fn) {
    if (!find(key)) return
    find(key).onclick = async () => {
      const current = version
      const buttons = panel.querySelectorAll('button')
      buttons.forEach((b) => (b.disabled = true))
      set('Working…')
      try {
        await fn()
      } catch (err) {
        if (current === version)
          set(String(err.shortMessage || err.message || 'Request failed').slice(0, 220))
      } finally {
        buttons.forEach((b) => (b.disabled = false))
      }
    }
  }
  function start() {
    version++
    sdk?.dispose()
    sdk = null
    page(`<h2>Run a delivery</h2><p><b>One wallet · Practice</b><br>Set the policy, fund an offer, accept as courier and tip as customer. Two BSC testnet transactions. No token approvals.</p>
    <p><b>Four wallets · Independent escrow</b><br>Use a different signer for each role. Only authorized wallets can reveal private amounts.</p>
    ${wallet ? action('connect', 'Connect on BSC testnet', true) : '<p>No injected wallet found. Open in an EVM wallet browser or install <a href="https://metamask.io/download/" target="_blank" rel="noopener">MetaMask ↗</a>.</p>'}
    <p>Use a test wallet with tBNB for gas. No real assets. To try a pay cut without a wallet, choose Play the platform on the home screen.</p>`)
    on('connect', connect)
  }
  async function connect() {
    await wallet.request({ method: 'eth_requestAccounts' })
    if (Number(await wallet.request({ method: 'eth_chainId' })) !== 97) {
      try {
        await wallet.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: '0x61' }],
        })
      } catch (error) {
        if (error.code !== 4902) throw error
        await wallet.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: '0x61',
              chainName: 'BNB Smart Chain Testnet',
              nativeCurrency: { name: 'Test BNB', symbol: 'tBNB', decimals: 18 },
              rpcUrls: ['https://bsc-testnet.bnbchain.org'],
              blockExplorerUrls: [explorer],
            },
          ],
        })
      }
    }
    provider = new BrowserProvider(wallet)
    if ((await provider.getNetwork()).chainId !== 97n) throw Error('Select BSC testnet (97).')
    if (!active) return
    signer = await provider.getSigner()
    user = await signer.getAddress()
    sdk = client(signer, web({ offloadEncrypt: false }))
    const [address, key] = location.hash.slice(5).split('/')
    if (location.hash.startsWith('#job=') && isHexString(key, 32)) return load(address, key)
    home()
  }
  function home() {
    page(`<h2>Delivery desk</h2><code>${user}</code>
    <p>One signer, all four roles. Try a low offer or a tip that exceeds the available balance.</p>
    ${action('solo', 'Practice with one wallet →', true)}
    <h3>Independent escrow · Four signers</h3>
    <p>Deploy as the cooperative, or open a shared delivery.</p>
    ${action('deploy', 'Deploy new escrow')}
    <h3>Existing delivery</h3><p></p>
    ${field('contract', 'Escrow address', '0x…')}${field('id', 'Delivery ID', '0x…')}
    ${action('open', 'Look up')}${action('example', 'Load example')}
    <p>Only authorized wallets can decrypt amounts. This site checks the contract code before enabling actions.</p>`)
    on('solo', () => {
      const epoch = version
      return practice({
        signer,
        user,
        sdk,
        page,
        on,
        set,
        find,
        home,
        current: () => active && epoch === version,
        action,
        link,
      })
    })
    on('open', () => load(value('contract'), value('id')))
    on('example', () => load(data.address, data.jobs[0].id))
    on('deploy', async () => {
      const deployed = await new ContractFactory(abi, bytecode.object, signer).deploy()
      set('Deploying ' + deployed.target)
      await deployed.waitForDeployment()
      await load(deployed.target, hexlify(randomBytes(32)))
    })
  }
  async function load(address, key) {
    if (!isHexString(key, 32) || key === ZeroHash) throw Error('Use the full 32-byte job ID.')
    id = key
    contract = new Contract(getAddress(address), abi, signer)
    const authority = await authenticate(contract, provider)
    const j = await contract.job(id),
      stage = Number(j.stage)
    const who =
      authority === user
        ? 'cooperative'
        : ['platform', 'courier', 'customer'].find((r) => j[r] === user) || 'observer'
    const canPay = (who === 'platform' && stage === 1) || (who === 'customer' && stage === 3)
    const expired = Number(j.deadline) <= Date.now() / 1000
    history.replaceState(null, '', '#job=' + contract.target + '/' + key)
    const asset = wrapper(signer)
    const permitted = canPay && (await asset.isOperator(user, contract.target))
    const actionArea = []
    if (!stage && who === 'cooperative') {
      actionArea.push(
        ...['platform', 'courier', 'customer'].map((r) => field(r, r + ' wallet', '0x…')),
        field('min', 'Minimum including bonuses'),
        action('create', 'Set encrypted policy · 24 hours', true),
      )
    }
    if (canPay && !expired) {
      actionArea.push(
        `<details><summary>Prepare a confidential balance</summary><p>Mint and wrap an unrelated test amount well before payment. These amounts are public.</p>${field('bulk', 'Test dollars to shield')}${action('mint', '1 · Mint')}${action('approve', '2 · Approve')}${action('wrap', '3 · Wrap')}</details>`,
      )
      if (!permitted)
        actionArea.push(
          '<p>Allow this escrow as an operator until the job expires. Only your own signed offer or tip can pull tokens.</p>',
          action('authorize', 'Authorize escrow', true),
        )
      else
        actionArea.push(
          field('amount', stage === 1 ? 'Full binding offer' : 'Tip amount'),
          action('pay', stage === 1 ? 'Encrypt and fund offer' : 'Encrypt tip and settle', true),
        )
    }
    if (stage === 2 && who === 'courier' && !expired)
      actionArea.push(action('accept', 'Verify floor and accept', true))
    if (stage === 2 && (expired || who === 'courier'))
      actionArea.push(action('refund', 'Decline and refund'))
    if (stage === 3 && expired) actionArea.push(action('release', 'Release base pay'))
    if (stage === 4) actionArea.push(action('finish', 'Verify & finalize result', true))
    if ([6, 8].includes(stage) && who === 'courier')
      actionArea.push(action('recover', 'Collect any unpaid balance'))
    if (stage === 7 && who === 'platform')
      actionArea.push(action('recoverRefund', 'Collect any unreturned funds'))
    if (['platform', 'customer'].includes(who))
      actionArea.push(action('revoke', 'Revoke token access'))
    const allowed = {
      platform: ['quote', 'funded', 'returned'],
      cooperative: ['floor'],
      courier: ['floor', 'quote', 'funded', 'paid'],
      customer: ['requested', 'received'],
      observer: [],
    }
    page(`<h2>${stages[stage]}</h2><code>${who} · ${user.slice(0, 10)}…</code>
      <p>Cooperative: ${link('address/' + authority, authority.slice(0, 10) + '…')} · ${link('address/' + contract.target, 'Contract')}</p>
      <details><summary>Delivery details</summary><p>${id}</p>${stage ? ['platform', 'courier', 'customer'].map((k) => `<p>${k}: ${j[k]}</p>`).join('') + '<p>Deadline: ' + new Date(Number(j.deadline) * 1000).toLocaleString() + '</p>' : ''}</details>
      ${action('copy', 'Copy link')}${action('refresh', 'Refresh')}${action('back', 'Desk')}
      ${allowed[who].some((k) => j[k] !== ZeroHash) ? action('decrypt', 'Read my amounts') : ''}
      <p id="private"></p>${actionArea.join('')}
      ${stage === 5 ? '<p>Tip verified. The full positive tip was extra.</p>' : stage === 6 ? '<p>No tip receipt. The full transfer could not be confirmed.</p>' : ''}`)
    const refresh = () => load(contract.target, id)
    on('refresh', refresh)
    on('back', () => {
      history.replaceState(null, '', location.pathname)
      home()
    })
    on('copy', async () => {
      await navigator.clipboard.writeText(location.href)
      set('Delivery link copied.')
    })
    on('decrypt', async () => {
      if (find('private').textContent) {
        find('private').textContent = ''
        find('decrypt').textContent = 'Read my amounts'
        set('')
        return
      }
      set('Sign the private decryption permit in your wallet.')
      const epoch = version
      const values = await privateAmounts(sdk, contract.target, j, allowed[who])
      if (!active || epoch !== version) return
      find('private').textContent = Object.entries(values)
        .map(([k, v]) => k + ': ' + money(v))
        .join(' · ')
      find('decrypt').textContent = 'Hide amounts'
      set('')
    })
    async function send(promise) {
      const tx = await promise
      set('Waiting for ' + tx.hash)
      await tx.wait()
      await refresh()
      set('Confirmed: ' + tx.hash)
    }
    const input = async (amount) => {
      if (parseUnits(amount, 6) <= 0n) throw Error('Enter a positive amount.')
      set('Encrypting locally. Confirm in your wallet when prompted.')
      return encrypt(sdk, contract.target, user, amount)
    }
    on('create', async () =>
      send(
        contract.open(
          id,
          ...['platform', 'courier', 'customer'].map((r) => getAddress(value(r))),
          Math.floor(Date.now() / 1000) + 86400,
          ...(await input(value('min'))),
        ),
      ),
    )
    const usd = new Contract(
      underlying,
      ['function mint(address,uint256)', 'function approve(address,uint256)'],
      signer,
    )
    for (const k of ['mint', 'approve', 'wrap'])
      on(k, async () => {
        const qty = parseUnits(value('bulk'), 6)
        if (qty <= 0n) throw Error('Enter a positive amount.')
        const tx = await (k === 'mint'
          ? usd.mint(user, qty)
          : k === 'approve'
            ? usd.approve(token, qty)
            : asset.wrap(user, qty))
        await tx.wait()
        set(k + ' confirmed. ' + tx.hash)
      })
    on('authorize', () => send(asset.setOperator(contract.target, j.deadline)))
    on('revoke', () => send(asset.setOperator(contract.target, 0)))
    on('pay', async () =>
      send(contract[stage === 1 ? 'offer' : 'tip'](id, ...(await input(value('amount'))))),
    )
    on('accept', async () => {
      const [valid, proof] = await reveal(sdk, j.eligible)
      if (!valid) throw Error('Funding or policy failed. Decline to return the funds.')
      await send(contract.accept(id, proof))
    })
    on('finish', async () => send(contract.finalize(id, ...(await reveal(sdk, j.verdict)))))
    for (const k of ['release', 'recover', 'recoverRefund', 'refund'])
      on(k, () => send(contract[k](id)))
  }
  const reset = () => {
    if (active) start()
  }
  wallet?.on?.('accountsChanged', reset)
  wallet?.on?.('chainChanged', reset)
  start()
  return () => {
    active = false
    sdk?.dispose()
    wallet?.removeListener?.('accountsChanged', reset)
    wallet?.removeListener?.('chainChanged', reset)
  }
}
