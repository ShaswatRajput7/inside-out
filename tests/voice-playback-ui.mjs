// Start `npm run dev` first. Uses silent test audio and mocked Storage downloads.
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const base = process.env.CHAT_TEST_URL || 'http://127.0.0.1:5173'
// Eight seconds of silent PCM isolates player lifecycle from codec differences.
const rate = 8000, samples = rate * 8, wav = Buffer.alloc(44 + samples * 2)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40)
try {
 for (const mobile of [false, true]) {
  const context = await browser.newContext({ hasTouch: mobile, viewport: { width: mobile ? 390 : 1280, height: 740 } })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
   window.voicePlaybackTest = { loads: 0, created: 0, revoked: 0, resolved: 0, rejected: [], failNextPlay: '' }
   const play = HTMLMediaElement.prototype.play, create = URL.createObjectURL, revoke = URL.revokeObjectURL
   HTMLMediaElement.prototype.play = function () {
    const test = window.voicePlaybackTest
    if (test.failNextPlay) { const name = test.failNextPlay; test.failNextPlay = ''; return Promise.reject(new DOMException('Test playback interruption', name)) }
    const pending = play.call(this)
    pending.then(() => test.resolved++, (error) => test.rejected.push(error.name))
    return pending
   }
   URL.createObjectURL = function (blob) { window.voicePlaybackTest.created++; return create.call(this, blob) }
   URL.revokeObjectURL = function (url) { window.voicePlaybackTest.revoked++; return revoke.call(this, url) }
   document.addEventListener('loadstart', (event) => { if (event.target.tagName === 'AUDIO') window.voicePlaybackTest.loads++ }, true)
  })
  let downloads = 0, failure = '', delay = 350, completed = 0
  await page.route('**/*.supabase.co/storage/**', async (route) => {
   downloads++
   const next = failure; failure = ''
   await new Promise((resolve) => setTimeout(resolve, delay))
   if (next === 'network') await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Temporary test download failure' }) })
   else await route.fulfill({ status: 200, contentType: 'audio/wav', body: next === 'decode' ? Buffer.from('invalid audio') : wav })
   completed++
  })
  const open = () => page.goto(`${base}/tests/fixtures/voice-playback.html`)
  const received = page.getByRole('group', { name: 'Received voice note', exact: true })
  const waitForPlayback = () => page.waitForFunction(() => { const audio = document.querySelector('audio'); return audio && !audio.paused && audio.currentTime > 0.25 })
  await open()
  await received.getByRole('button', { name: 'Play voice note', exact: true }).click()
  await waitForPlayback()
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.equal(downloads, 1)
  assert.deepEqual(await page.evaluate(() => ({ loads: window.voicePlaybackTest.loads, rejected: window.voicePlaybackTest.rejected })), { loads: 1, rejected: [] }, 'first play loads the downloaded source exactly once')
  const previousTime = await received.locator('audio').evaluate((audio) => audio.currentTime)
  await page.getByRole('button', { name: 'Rerender 0' }).click()
  await received.getByRole('button', { name: /Playback speed 1 times/ }).click()
  await page.waitForFunction((time) => document.querySelector('audio').currentTime > time + 0.2, previousTime)
  assert.equal(await received.locator('audio').evaluate((audio) => audio.playbackRate), 1.5)
  assert.equal(await page.evaluate(() => window.voicePlaybackTest.loads), 1, 'renders do not restart loading')
  await received.getByRole('button', { name: 'Pause voice note', exact: true }).click()
  await received.getByRole('slider', { name: 'Seek voice note' }).fill('2')
  await received.getByRole('button', { name: 'Play voice note', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('audio').currentTime > 2.25 && !document.querySelector('audio').paused)
  assert.equal(downloads, 1, 'resume reuses the downloaded recording')
  await page.getByRole('button', { name: 'Toggle second player' }).click()
  const second = page.getByRole('group', { name: 'Second voice note', exact: true })
  await second.getByRole('button', { name: 'Play voice note', exact: true }).click()
  await page.waitForFunction(() => { const audio = document.querySelectorAll('audio'); return audio[0].paused && !audio[1].paused && audio[1].currentTime > 0.25 })
  await page.getByRole('button', { name: 'Toggle player', exact: true }).click()
  await page.getByRole('button', { name: 'Toggle second player', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => ({ created: window.voicePlaybackTest.created, revoked: window.voicePlaybackTest.revoked })), { created: 2, revoked: 2 }, 'unmount revokes downloaded URLs')

  for (const type of ['network', 'decode']) {
   failure = type
   await open()
   const before = downloads
   await received.getByRole('button', { name: 'Play voice note', exact: true }).click()
   await page.getByRole('alert').waitFor()
   await received.getByRole('button', { name: 'Play voice note', exact: true }).click()
   await waitForPlayback()
   assert.equal(downloads - before, 2, `${type} failures can fetch a fresh recording on retry`)
   assert.equal(await page.getByRole('alert').count(), 0)
  }
  for (const name of ['NotAllowedError', 'AbortError']) {
   await open()
   await page.evaluate((value) => { window.voicePlaybackTest.failNextPlay = value }, name)
   await received.getByRole('button', { name: 'Play voice note', exact: true }).click()
   if (name === 'NotAllowedError') await page.getByRole('alert').filter({ hasText: 'Tap play again' }).waitFor()
   else {
    await page.waitForFunction(() => document.querySelector('audio').src.startsWith('blob:'))
    assert.equal(await page.getByRole('alert').count(), 0, 'intentional cancellation is not a media failure')
   }
   await received.getByRole('button', { name: 'Play voice note', exact: true }).click()
   await waitForPlayback()
   assert.equal(await page.getByRole('alert').count(), 0)
  }
  delay = 600
  await open()
  const before = completed
  await received.getByRole('button', { name: 'Play voice note', exact: true }).click()
  await page.getByRole('button', { name: 'Toggle player', exact: true }).click()
  while (completed === before) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(await page.evaluate(() => window.voicePlaybackTest.created), 0, 'a late download after unmount cannot allocate or play audio')
  assert.deepEqual(errors, [])
  console.log(`Passed ${mobile ? 'mobile' : 'desktop'} playback: first-click progress, one source load, rerenders, speed, seek/resume, single playback, retries, gesture errors, cancellation and disposal`)
  await context.close()
 }
} finally { await browser.close() }
