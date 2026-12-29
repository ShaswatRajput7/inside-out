// Optional browser regression check. Start `npm run dev` first.
// PLAYWRIGHT_MODULE can point to an existing installation without adding a dependency.
import assert from 'node:assert/strict'
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
const base = process.env.CHAT_TEST_URL || 'http://127.0.0.1:5173'
const context = await browser.newContext({ viewport: { width: 320, height: 740 }, hasTouch: true, permissions: ['microphone'] })
const page = await context.newPage()
await page.addInitScript(() => {
  window.voiceTestStreams = []
  const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (constraints) => { const stream = await getMedia(constraints); window.voiceTestStreams.push(stream); return stream }
})
page.setDefaultTimeout(10000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
let messages = [], uploadCount = 0, finalizeCount = 0, failFinalize = true, audioBytes, legacySchema = false, legacyFallbacks = 0
const voice = { id: '20000000-0000-0000-0000-000000000001', storage_path: 'test/voice.webm', duration_ms: 1600, state: 'ready', expires_at: new Date(Date.now() + 3600000).toISOString() }
await page.route('**/*.supabase.co/**', async (route) => {
  const request = route.request(), url = new URL(request.url()), path = url.pathname
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  if (path.includes('/rpc/get_conversation_magic')) return json([{ conversation_id: '10000000-0000-0000-0000-000000000001', effect_id: null, server_now: new Date().toISOString() }])
  if (path.includes('/conversation_themes')) return json(null)
  if (path.includes('/rpc/reserve_chat_voice')) return legacySchema ? json({ code: 'PGRST202', message: 'Function unavailable' }, 404) : json([{ id: voice.id, storage_path: voice.storage_path }])
  if (path.includes('/rpc/finalize_chat_voice')) {
    finalizeCount++
    if (failFinalize) { failFinalize = false; return json({ message: 'Temporary upload failure. Please retry.', code: 'TEST' }, 500) }
    const { message_id } = request.postDataJSON()
    messages = [{ id: message_id, sender_id: 'alice', content: '', kind: 'voice', created_at: new Date().toISOString(), voice }]
    return json(message_id)
  }
  if (path.includes('/storage/v1/object/')) {
    if (request.method() === 'POST') {
      uploadCount++
      const form = await new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } }).formData()
      const file = [...form.values()].find((value) => typeof value !== 'string')
      assert.equal(file.type, 'audio/webm', 'multipart upload strips codec parameters for Storage MIME validation')
      audioBytes = Buffer.from(await file.arrayBuffer())
      return json({ Key: voice.storage_path })
    }
    return route.fulfill({ status: 200, contentType: 'audio/webm', body: audioBytes || Buffer.alloc(0) })
  }
  if (path.endsWith('/messages')) {
    if (legacySchema && url.searchParams.get('select')?.includes('chat_voice_uploads')) { legacyFallbacks++; return json({ code: 'PGRST200', message: 'Could not find a relationship between messages and chat_voice_uploads' }, 400) }
    if (request.method() === 'POST') {
      const sent = request.postDataJSON()
      messages.push({ ...sent, created_at: new Date().toISOString(), kind: 'text' })
      return json(messages.at(-1))
    }
    return json(request.headers().accept?.includes('vnd.pgrst.object') ? messages.at(-1) : messages)
  }
  if (path.includes('/message_reactions')) return json([])
  return json(null)
})
try {
  await page.goto(`${base}/tests/fixtures/mobile-chat.html`)
  await page.getByRole('textbox', { name: /Message A very long/ }).waitFor()
  for (const width of [320, 360, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 740 })
    const layout = await page.evaluate(() => {
      const header = document.querySelector('.chat-header'), title = document.querySelector('.chat-heading h1'), composer = document.querySelector('.composer')
      return { overflow: document.documentElement.scrollWidth > innerWidth, title: title.getBoundingClientRect().width, header: header.scrollWidth > header.clientWidth, composer: composer.scrollWidth > composer.clientWidth }
    })
    assert.equal(layout.overflow, false, `page overflow at ${width}`)
    assert.equal(layout.header, false, `header overflow at ${width}`)
    assert.equal(layout.composer, false, `composer overflow at ${width}`)
    assert.ok(layout.title > 80, `title squeezed at ${width}`)
  }
  await page.setViewportSize({ width: 320, height: 740 })
  await page.getByRole('button', { name: 'Conversation options', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Shadow Mode' }).click()
  await page.getByLabel('Shadow Mode is on', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Conversation options', exact: true }).click()
  assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Shadow Mode' }).getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('menu').count(), 0)
  await page.getByRole('button', { name: 'Conversation options', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Shadow Mode' }).click()
  await page.getByRole('button', { name: 'Conversation options', exact: true }).focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('End')
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Clear Chat')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Conversation options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Clear Chat', exact: true }).click()
  await page.getByRole('dialog', { name: 'Clear Chat?' }).waitFor()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Conversation options', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Change theme', exact: true }).click()
  await page.getByRole('dialog').waitFor()
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click()
  await page.getByRole('button', { name: 'Add to message' }).click()
  await page.getByRole('menuitem', { name: 'Emoji', exact: true }).click()
  await page.locator('.emoji-popup').waitFor()
  await page.keyboard.press('Escape')
  const textbox = page.getByRole('textbox')
  await textbox.fill('Long mobile message '.repeat(20))
  await textbox.press('Enter')
  assert.equal(await textbox.inputValue(), 'Long mobile message '.repeat(20) + '\n', 'mobile Enter inserts a new line')
  await textbox.fill('')
  await page.getByRole('button', { name: 'Record voice note', exact: true }).click()
  await page.getByText('Recording', { exact: true }).waitFor()
  await page.waitForTimeout(1300)
  await page.getByRole('button', { name: 'Stop recording and preview' }).click()
  await page.getByRole('group', { name: 'Voice note preview' }).waitFor()
  assert.equal(await page.evaluate(() => window.voiceTestStreams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended'))), true, 'stopping releases the microphone')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.getByRole('button', { name: 'Play voice note', exact: true }).click()
  await page.getByRole('button', { name: 'Pause voice note', exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.15 && !document.querySelector('audio').paused)
  assert.equal(await page.locator('.voice-error').count(), 0, 'preview really plays without reporting an error')
  await page.getByRole('button', { name: /Playback speed 1 times/ }).click()
  assert.equal(await page.locator('audio').evaluate((el) => el.playbackRate), 1.5)
  await page.getByRole('button', { name: 'Pause voice note', exact: true }).click()
  await page.getByRole('button', { name: 'Send voice note', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Temporary upload failure' }).waitFor()
  await page.getByRole('group', { name: 'Voice note preview' }).waitFor()
  await page.getByRole('button', { name: 'Send voice note', exact: true }).click()
  await page.getByRole('group', { name: 'Voice note', exact: true }).waitFor()
  assert.equal(uploadCount, 1, 'retry reuses uploaded audio')
  assert.equal(finalizeCount, 2)
  assert.equal(messages.length, 1)
  await page.getByRole('button', { name: 'Play voice note', exact: true }).click()
  await page.getByRole('button', { name: 'Pause voice note', exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.15 && !document.querySelector('audio').paused)
  assert.equal(await page.locator('.voice-error').count(), 0, 'downloaded voice note really plays without being aborted by a render')
  await page.getByRole('slider', { name: 'Seek voice note' }).fill('0.5')
  assert.ok(await page.locator('audio').evaluate((el) => el.currentTime >= 0.5))
  await page.getByRole('button', { name: 'Pause voice note', exact: true }).click()
  await page.getByRole('button', { name: 'Record voice note', exact: true }).click()
  await page.getByText('Recording', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Cancel voice recording' }).click()
  await page.getByRole('button', { name: 'Record voice note', exact: true }).waitFor()
  assert.equal(await page.getByRole('group', { name: 'Voice note preview' }).count(), 0)
  assert.equal(await page.evaluate(() => window.voiceTestStreams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended'))), true, 'cancelling releases the microphone')
  await page.evaluate(() => {
    const getMedia = navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia = async (constraints) => { const stream = await getMedia(constraints); await new Promise((resolve) => setTimeout(resolve, 500)); return stream }
  })
  await page.getByRole('button', { name: 'Record voice note', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel voice recording' }).click()
  await page.waitForTimeout(700)
  assert.equal(await page.evaluate(() => window.voiceTestStreams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended'))), true, 'cancelling during permission acquisition stops a late stream')
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError') } })
  await page.getByRole('button', { name: 'Record voice note', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Microphone access was blocked' }).waitFor()
  await page.getByRole('button', { name: 'Switch conversation type' }).click()
  await page.getByRole('button', { name: 'Conversation options', exact: true }).click()
  assert.equal(await page.getByRole('menuitem', { name: 'Clear Chat' }).count(), 0)
  await page.getByRole('menuitem', { name: 'Group members' }).click()
  await page.getByText('Members opened', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  await page.screenshot({ path: '/tmp/inside-out-mobile-chat.png', fullPage: true })
  legacySchema = true; messages = []
  await page.reload()
  await page.getByRole('textbox').waitFor()
  await page.waitForFunction(() => !document.querySelector('.message-list .loading'))
  assert.ok(legacyFallbacks > 0, 'missing voice schema falls back to the old message selection')
  assert.equal(await page.getByRole('alert').count(), 0)
  await page.getByRole('textbox').fill('Text chat still works before migration')
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  await page.getByText('Text chat still works before migration', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Record voice note', exact: true }).click()
  await page.getByText('Recording', { exact: true }).waitFor()
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Stop recording and preview' }).click()
  await page.getByRole('button', { name: 'Send voice note', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Voice notes are not available yet' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Passed 320–1280px layout, menus, touch Enter, real recording, playback, seeking, speed, upload retry, microphone cleanup, permission denial, group actions and pre-migration compatibility')
} finally { await browser.close() }
