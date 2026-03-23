import { removeBackground } from '@imgly/background-removal'
import UPNG from 'upng-js'

self.onmessage = async ({ data: { id, blob } }) => {
  try {
    const rawResult = await removeBackground(blob, {
      output: { format: 'image/png', quality: 1 },
    })

    self.postMessage({ type: 'optimizing', id })

    const bitmap = await createImageBitmap(rawResult)
    const { width, height } = bitmap
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const { data: pixels } = ctx.getImageData(0, 0, width, height)
    const buffer = UPNG.encode([pixels.buffer], width, height, 256)
    const optimizedBlob = new Blob([buffer], { type: 'image/png' })

    self.postMessage({ type: 'done', id, blob: optimizedBlob })
  } catch (err) {
    self.postMessage({ type: 'error', id, error: err.message })
  }
}
