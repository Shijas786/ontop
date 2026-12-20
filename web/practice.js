import { Contract, ZeroHash, parseUnits, formatUnits } from 'ethers'
import { abi, deployedBytecode } from '../out/Practice.sol/Practice.json'
import { encrypt, privateAmounts, reveal } from './protocol.js'

const address = '0xBF276dFcEBf322e1aAbd664a08b6bf6e7DDe5176'
const fields = ['floor', 'quote', 'funded', 'requested', 'received', 'paid']

export async function practice({
  signer,
  user,
  sdk,
  page,
  on,
  set,
  find,
  home,
  current,
  action,
  link,
}) {
  const lab = new Contract(address, abi, signer)
  if (
    (await signer.provider.getCode(address)).toLowerCase() !== deployedBytecode.object.toLowerCase()
  )
    throw Error('Practice contract does not match the local build.')
  const last = await lab.rounds(user)
  const label = (name, title, amount) =>
    `<label for="${name}">${title}</label><input id="${name}" inputmode="decimal" autocomplete="off" value="${amount}">`
  function amount(name) {
    const value = parseUnits(find(name).value, 6)
    if (value <= 0n || value >= 2n ** 64n) throw Error('Enter a positive amount in range.')
    return value
  }
  function screen(step, heading, html, tx) {
    if (!current()) return
    page(`<h2>${heading}</h2>
    <div class="progress">${['Policy', 'Offer', 'Courier', 'Tip', 'Result'].map((s, i) => `<span class="${i <= step ? 'done' : ''}">${s}</span>`).join('')}</div>
    <p>Practice · ${user.slice(0, 8)}… · ${link('address/' + address, 'Test contract')}</p>
    ${html}
    ${tx ? '<p>' + link('tx/' + tx, 'View transaction') + '</p>' : ''}
    ${action('exit', 'Delivery desk')}${step ? action('again', 'Start over') : ''}`)
    on('exit', home)
    on('again', () => policy(false))
  }
  function policy(resume) {
    screen(
      0,
      'Set the pay floor',
      `<p>You play all four roles. Two transactions use real encrypted test tokens and tBNB gas. Only your wallet can reveal all the amounts. This is not a multi-party receipt.</p>
      ${label('floor', 'Cooperative minimum, including bonuses', '12')}
      ${action('next', 'Set minimum →', true)}
      ${resume ? action('resume', 'Resume latest round') : ''}`,
    )
    on('next', () => offer(amount('floor')))
    on('resume', () => check(last))
  }
  function offer(floor) {
    screen(
      1,
      'Make a binding offer',
      `<p>As the platform, fund the full offer. Try $14, or $11 to fall below the default floor. A test faucet supplies $100 in mock funds.</p>
      ${label('quote', 'Platform offer', '14')}${action('lock', 'Encrypt & fund · 1 of 2', true)}
      <p>Both entries are encrypted together in practice. The independent escrow commits the policy separately.</p>`,
    )
    on('lock', async () => {
      const values = [floor, amount('quote')].map((value) => ({ type: 'euint64', value }))
      set('Encrypting both inputs with Zama…')
      const input = await sdk.encrypt({ contractAddress: address, userAddress: user, values })
      if (!current()) return
      set('Confirm funding in your wallet.')
      const tx = await lab.lock(...input.encryptedValues, input.inputProof)
      await wait(tx)
    })
  }
  async function wait(tx) {
    if (current()) set('Confirming ' + tx.hash)
    await tx.wait()
    if (current()) await check(await lab.rounds(user), tx.hash)
  }
  async function check(round, hash) {
    if (!current()) return
    const settled = round.verdict !== ZeroHash
    screen(
      settled ? 4 : 2,
      'Checking the proof',
      `<p>Waiting for Zama’s signed result. If it takes a while, refresh the proof without paying again.</p>${action('refresh', 'Refresh proof')}`,
      hash,
    )
    find('refresh').disabled = true
    const waiting = find('refresh')
    try {
      const [pass, proof] = await reveal(sdk, settled ? round.verdict : round.eligible)
      if (!current() || waiting !== find('refresh')) return
      const heading = settled
        ? pass
          ? 'Full tip delivered'
          : 'Receipt withheld'
        : pass
          ? 'Offer ready'
          : 'Offer blocked'
      const detail = settled
        ? pass
          ? 'The tip arrived in full and your wallet received the combined payout.'
          : 'The actual transfers did not satisfy the receipt rule. Reveal the amounts to see what moved.'
        : pass
          ? 'The platform funded the entire offer and met the minimum. Check the amounts before accepting.'
          : 'The funding or minimum check failed. No tip can be taken.'
      screen(
        settled ? 4 : 2,
        heading,
        `<div class="explain ${pass ? '' : 'negative'}">${detail}</div>
        <p>Zama signed result · ${pass ? 'True' : 'False'}</p>
        ${action('reveal', 'Reveal my amounts')}<div id="values"></div>
        ${pass && !settled ? action('accept', 'Accept as courier →', true) : ''}
        <p>Practice uses one signer. In escrow, the customer cannot read the payout.</p>`,
        hash,
      )
      on('accept', () => customer(proof))
      on('reveal', async () => {
        const target = find('values')
        if (target.childElementCount) {
          target.replaceChildren()
          find('reveal').textContent = 'Reveal my amounts'
          set('')
          return
        }
        set('Authorize private decryption in your wallet.')
        const amounts = await privateAmounts(sdk, address, round, fields)
        if (!current() || target !== find('values')) return
        target.innerHTML = Object.entries(amounts)
          .map(
            ([key, v]) =>
              `<div class="line amount"><span>${key}</span><b>$${formatUnits(v, 6)}</b></div>`,
          )
          .join('')
        find('reveal').textContent = 'Hide amounts'
        set('')
      })
    } catch {
      if (!current() || waiting !== find('refresh')) return
      waiting.disabled = false
      on('refresh', () => check(round, hash))
      set('No proof confirmed yet. Retry the check, not the transfer.')
    }
  }
  function customer(proof) {
    screen(
      3,
      'Add the tip',
      `<p>As the customer, try a $3 tip. Choose a $1 test balance to see a successful transaction move zero tip.</p>
      ${label('tip', 'Customer tip', '3')}
      <label for="funds">Public test balance</label>
      <select id="funds"><option value="50">$50 · funded</option><option value="1">$1 · low balance</option></select>
      ${action('send', 'Accept & settle · 2 of 2', true)}
      <p>Practice submits your acceptance and tip together. Mock tokens pay out to your connected wallet.</p>`,
    )
    on('send', async () => {
      const tip = amount('tip'),
        low = find('funds').value === '1'
      set('Encrypting the tip with Zama…')
      const args = await encrypt(sdk, address, user, formatUnits(tip, 6))
      if (!current()) return
      set('Confirm settlement in your wallet.')
      await wait(await lab.acceptAndTip(...args, proof, low))
    })
  }
  if (current()) policy(last.eligible !== ZeroHash)
}
