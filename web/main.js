import '@fontsource-variable/plus-jakarta-sans'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './style.css'
import data from './bsc.json' with { type: 'json' }
import { verify, tryPayCut } from './verify.js'

const $ = (selector) => document.querySelector(selector)
const paper = $('#paper'),
  panel = $('#panel'),
  dialog = $('dialog')
const symbols = {
  sound: '<path d="M3 9v6h4l5 4V5L7 9zM16 9q3 3 0 6m3-9q6 6 0 12"/>',
  muted: '<path d="M3 9v6h4l5 4V5L7 9zM16 10l5 5m0-5-5 5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 018 0v3M12 15v2"/>',
  tick: '<path d="M5 12l5 5L20 6"/>',
  cross: '<path d="M6 6l12 12M18 6 6 18"/>',
}
const icon = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true">${symbols[key]}</svg>`
let index = 0,
  role = 0,
  audio,
  sound = false
function tone(notes = [480, 640]) {
  if (!sound) return
  audio ||= new AudioContext()
  notes.forEach((f, i) => {
    const osc = audio.createOscillator(),
      gain = audio.createGain(),
      t = audio.currentTime + i * 0.075
    osc.frequency.value = f
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(0.055, t + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34)
    osc.connect(gain).connect(audio.destination)
    osc.start(t)
    osc.stop(t + 0.36)
  })
}
$('#sound').innerHTML = icon('muted')
$('#sound').onclick = () => {
  sound = !sound
  $('#sound').innerHTML = icon(sound ? 'sound' : 'muted')
  $('#sound').setAttribute('aria-pressed', sound)
  $('#sound').setAttribute('aria-label', sound ? 'Turn sound off' : 'Turn sound on')
  tone()
}

const labels = ['Full tip', 'Failed tip', 'Low offer']
function render() {
  const low = index === 2,
    failed = index === 1
  const job = data.jobs[index]
  const title = [
    ['Your delivery pay', 'Your full $3 was extra', 'Tip verified'],
    ['Your offer held', 'No tip receipt', 'Receipt withheld'],
    ['Offer blocked', 'Tipping unavailable', 'Offer ineligible'],
  ][index][role]
  const secret = `<span class="private">${icon('lock')} Private</span>`
  const tip = low ? '—' : failed ? '$0.00' : '+ $3.00'
  const shown = low ? 'Not paid' : failed ? '$14.00' : '$17.00'
  const rows = [
    [
      ['Agreed minimum', '$12.00'],
      [low ? 'Offered pay' : 'Locked offer', low ? '$11.00' : '$14.00'],
      ['Tip received', tip],
      ['Courier payout', shown],
    ],
    [
      ['Courier offer', secret],
      ['Tip requested', low ? '—' : '$3.00'],
      ['Tip received', tip],
      ['Courier payout', secret],
    ],
    [
      ['Pay policy', secret],
      ['Offer & tip', secret],
      ['Payout', secret],
      ['Result', low ? 'Refunded' : failed ? 'Withheld' : 'Verified'],
    ],
  ][role]
  const message = low
    ? 'The offer didn’t meet the agreed minimum. No tip could be taken.'
    : failed
      ? 'The transaction succeeded, but the tip didn’t arrive. The courier kept the locked pay.'
      : role === 2
        ? 'Only the result is public. No pay or tip amounts appear in this receipt.'
        : 'The full offer was funded first. The entire tip reached the courier on top.'
  $('#job').textContent = 'Order 0' + (841 + index)
  $('#stamp').textContent = job.id.slice(0, 8) + '…' + job.id.slice(-5)
  $('#bars').style.backgroundImage =
    'linear-gradient(to right,' +
    Array.from(job.id.slice(2))
      .map(
        (char, i) =>
          `${i % 2 ? 'transparent' : '#281e3a'} ${i * 1.55}% ${i * 1.55 + parseInt(char, 16) * 0.06}%`,
      )
      .join(',') +
    ')'
  $('#body').innerHTML = `<h2>${title}</h2>
    ${rows.map(([key, value]) => `<div class="line amount"><span>${key}</span><b>${value}</b></div>`).join('')}
    <div class="explain ${index ? 'negative' : ''}">${icon(index ? 'cross' : 'tick')}<span>${message}</span></div>`
  for (const [group, active] of [
    ['#cases', index],
    ['#roles', role],
  ]) {
    ;[...$(group).children].forEach((button, i) =>
      button.setAttribute('aria-pressed', active === i),
    )
  }
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    paper.animate(
      [
        { transform: 'translateY(-7px) rotate(-.5deg)', opacity: 0.65 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 270 },
    )
}
for (const group of ['#cases', '#roles']) {
  ;[...$(group).children].forEach(
    (button, i) =>
      (button.onclick = () => {
        if (group === '#roles') role = i
        else index = i
        tone([400 + i * 75])
        render()
      }),
  )
}
render()

let dispose,
  version = 0
function show(content) {
  panel.innerHTML = content
  dialog.showModal()
  dialog.scrollTop = 0
  tone([570])
  return ++version
}
$('#close').onclick = () => dialog.close()
dialog.onclose = () => {
  version++
  dispose?.()
  dispose = null
  panel.replaceChildren()
}
dialog.onclick = (e) => {
  if (
    e.target === dialog &&
    (e.clientX < dialog.getBoundingClientRect().left ||
      e.clientX > dialog.getBoundingClientRect().right)
  )
    dialog.close()
}
$('#why').onclick = () =>
  show(`<label>How it works</label><h2>What did the tip change?</h2>
<p>Suppose a platform offers $14, then cuts its contribution to $11 after seeing a $3 tip. The courier still gets $14. The tip made no difference.</p>
<h3>1. Fund the whole promise</h3><p>A cooperative sets a private minimum, including guaranteed bonuses. The platform funds one offer. The courier checks and accepts it before tipping opens.</p>
<h3>2. Check both transfers</h3><p>Zama FHE compares encrypted amounts. A receipt requires a positive tip received in full and a payout equal to the funded offer plus that tip.</p>
<h3>3. Reveal the verdict</h3><p>Public escrow would expose pay. Here the chain reveals eligibility and the result, plus addresses and timing. The courier can infer the tip. The customer cannot read the payout.</p>
<p>OnTop cannot police off-platform cuts, job classification, or legal wage compliance. These are real testnet jobs with fictional amounts, not wages.</p>`)
const explorer = (hash) => 'https://testnet.bscscan.com/tx/' + hash
$('#challenge').onclick = () => {
  const seq = show(`<label>Play the platform · BSC testnet</label>
    <h2>Can you pocket the tip?</h2>
    <p>The courier accepted $14 on order 0841. You expect a $3 tip. Try replacing the offer with $11 before the customer pays.</p>
    <div class="line amount"><span>Original offer</span><b>$14.00</b></div>
    <div class="line amount"><span>Replacement</span><b>$11.00</b></div>
    <button class="primary" id="cut">Try cutting pay by $3 →</button>
    <div role="status" id="check">Read-only simulation. No signature, gas or funds needed.</div>
    <p>We call the deployed escrow as the platform at the <a target="_blank" rel="noopener" href="${explorer(data.jobs[0].accept)}">acceptance block ↗</a>, using the encrypted input from the <a target="_blank" rel="noopener" href="${explorer(data.jobs[2].offer)}">low offer ↗</a>. Amounts are disclosed examples.</p>`)
  $('#cut').onclick = async () => {
    const button = $('#cut')
    button.disabled = true
    $('#check').textContent = 'Checking the accepted order on BSC…'
    try {
      const { block, reason } = await tryPayCut()
      if (seq !== version) return
      $('#check').className = 'ok'
      $('#check').innerHTML =
        `<b>Pay cut blocked</b><br>The $14 offer stays locked. After acceptance, even the platform cannot replace it.<code>${reason} · Block ${block}</code>`
      button.hidden = true
      tone([523, 659, 784])
    } catch {
      if (seq !== version) return
      $('#check').textContent =
        'Could not confirm the result. Retry with an archive RPC using the independent verifier.'
      button.disabled = false
    }
  }
}
$('#verify').onclick = async () => {
  const job = data.jobs[index]
  const names = {
    open: 'Minimum committed',
    offer: 'Offer funded',
    accept: 'Courier accepted',
    tip: 'Tip & payout',
    finalize: 'Receipt decision',
    refund: 'Offer refunded',
  }
  const seq = show(`<label>Independent verification</label><h2>${labels[index]}</h2>
    <div id="check" role="status">Reading BSC testnet and checking Zama signatures…</div>
    <p>Chain 97 · cUSDCMock · <a target="_blank" rel="noopener" href="https://repo.sourcify.dev/97/${data.address}">Verified source ↗</a></p>
    ${Object.entries(names)
      .filter(([key]) => job[key])
      .map(
        ([key, title]) =>
          `<a class="line tx" target="_blank" rel="noopener" href="${explorer(job[key])}">${title}<code>${job[key].slice(0, 10)}… ↗</code></a>`,
      )
      .join('')}
    <p>The verifier checks the escrow code, job, event and signed result. The amounts shown in the walkthrough are disclosed examples, not public proof data.</p>
    <a href="https://github.com/Shijas786/ontop#verify-without-the-site" target="_blank" rel="noopener">Run the verifier yourself ↗</a>`)
  try {
    const result = await verify(job)
    if (seq !== version) return
    const pass = result.stage === 5
    tone(pass ? [523, 659, 784, 1047] : [480, 320])
    $('#check').className = pass ? 'ok' : 'negative'
    $('#check').innerHTML =
      `<b>${pass ? 'Tip verified' : result.stage === 6 ? 'Receipt withheld' : 'Eligibility failed'}</b>
      <br>Zama proof valid · Block ${result.block}<code>${result.handle}</code>`
  } catch {
    if (seq !== version) return
    $('#check').textContent =
      'Could not verify the chain record. No result confirmed. Close and retry, or use the independent verifier.'
  }
}
$('#wallet').onclick = async () => {
  const seq = show('<label>Live workspace</label><h2>Loading wallet tools…</h2>')
  try {
    const { workspace } = await import('./wallet.js')
    if (seq === version) dispose = workspace(panel)
  } catch {
    if (seq === version)
      panel.textContent = 'Wallet tools could not load. Refresh the page to try again.'
  }
}
if (location.hash.startsWith('#job=')) $('#wallet').click()
