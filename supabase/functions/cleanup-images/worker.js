// Storage removal is always performed through the API, never by deleting storage.objects rows.
async function cleanMedia(api, item, kind, bucket, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  let failure
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { error } = await api.storage.from(bucket).remove([item.storage_path])
      if (error && !['404', 'not_found'].includes(String(error.statusCode || error.status || error.code))) throw error
      const result = await api.rpc(`complete_${kind}_cleanup`, { upload_id: item.id })
      if (result.error) throw result.error
      return true
    } catch (error) {
      failure = error
      if (attempt < 2) await wait(150 * (attempt + 1))
    }
  }
  await api.rpc(`fail_${kind}_cleanup`, { upload_id: item.id, error_text: failure?.message || 'Storage cleanup failed' })
  return false
}
export const cleanImage = (api, item, wait) => cleanMedia(api, item, 'image', 'chat-images', wait)
export const cleanVoice = (api, item, wait) => cleanMedia(api, item, 'voice', 'chat-voice-notes', wait)

export async function runCleanup(api) {
  let removed = 0, failed = 0
  const deadline = Date.now() + 50000
  const drained = new Set()
  for (let batch = 0; batch < 5 && Date.now() < deadline && drained.size < 2; batch++) {
    for (const kind of ['image', 'voice']) {
      if (drained.has(kind) || Date.now() >= deadline) continue
      const { data, error } = await api.rpc(`claim_${kind}_cleanup`, { batch_size: 100 })
      // Safe to deploy the worker before the optional voice-note migration.
      if (error) {
        if (kind === 'voice' && error.code === 'PGRST202') { drained.add(kind); continue }
        throw error
      }
      if (!data?.length) { drained.add(kind); continue }
      for (let offset = 0; offset < data.length; offset += 5) {
        const results = await Promise.all(data.slice(offset, offset + 5).map((item) => kind === 'voice' ? cleanVoice(api, item) : cleanImage(api, item)))
        removed += results.filter(Boolean).length
        failed += results.filter((value) => !value).length
      }
    }
  }
  return { removed, failed }
}
