import { useState, useRef, useCallback, useEffect } from 'react'
import JSZip from 'jszip'
import styles from './App.module.css'

const STAGE = {
  QUEUED:      'queued',
  FETCHING:    'fetching',
  REMOVING_BG: 'removing_bg',
  OPTIMIZING:  'optimizing',
  DONE:        'done',
  ERROR:       'error',
}

const STAGE_LABEL = {
  queued:      'Queued',
  fetching:    'Fetching',
  removing_bg: 'Removing BG',
  optimizing:  'Optimizing',
  done:        'Done',
  error:       'Error',
}

const ACTIVE_STAGES = new Set([STAGE.FETCHING, STAGE.REMOVING_BG, STAGE.OPTIMIZING])

let idCounter = 0

function labelFromUrl(url) {
  try {
    const path = new URL(url).pathname
    const seg = path.split('/').filter(Boolean).pop() || 'image'
    return seg.replace(/\.[^.]+$/, '') || 'image'
  } catch {
    return 'image'
  }
}

function createItem(url) {
  return {
    id: ++idCounter,
    url,
    label: labelFromUrl(url),
    stage: STAGE.QUEUED,
    originalUrl: null,
    resultUrl: null,
    resultBlob: null,
    error: null,
  }
}

async function fetchImage(url) {
  // Try direct first
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    if (!blob.type.startsWith('image/')) throw new Error('Not an image')
    return blob
  } catch { /* fall through to proxy */ }

  // images.weserv.nl is a dedicated image proxy — handles hotlink protection better
  const proxied = `https://images.weserv.nl/?url=${encodeURIComponent(url)}`
  const res2 = await fetch(proxied)
  if (!res2.ok) throw new Error(`HTTP ${res2.status} — server blocked access`)
  return await res2.blob()
}

export default function App() {
  const [rawInput, setRawInput] = useState('')
  const [items, setItems] = useState([])
  const [isProcessing, setIsProcessing] = useState(false)
  const [selected, setSelected] = useState(null)
  const processingRef = useRef(false)
  const workerRef = useRef(null)
  const pendingRef = useRef({})

  // Spin up the worker once
  useEffect(() => {
    const worker = new Worker(new URL('./bgWorker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      const pending = pendingRef.current[data.id]
      if (!pending) return
      if (data.type === 'optimizing') {
        pending.onStage(STAGE.OPTIMIZING)
      } else if (data.type === 'done') {
        delete pendingRef.current[data.id]
        pending.resolve(data.blob)
      } else if (data.type === 'error') {
        delete pendingRef.current[data.id]
        pending.reject(new Error(data.error))
      }
    }
    workerRef.current = worker
    return () => worker.terminate()
  }, [])

  const updateItem = useCallback((id, patch) => {
    setItems(prev => prev.map(it => it.id === id ? { ...it, ...patch } : it))
  }, [])

  const processItem = useCallback(async (item) => {
    try {
      updateItem(item.id, { stage: STAGE.FETCHING })
      const rawBlob = await fetchImage(item.url)
      const originalUrl = URL.createObjectURL(rawBlob)
      updateItem(item.id, { stage: STAGE.REMOVING_BG, originalUrl })

      const optimizedBlob = await new Promise((resolve, reject) => {
        pendingRef.current[item.id] = {
          resolve,
          reject,
          onStage: (stage) => updateItem(item.id, { stage }),
        }
        workerRef.current.postMessage({ id: item.id, blob: rawBlob })
      })

      const resultUrl = URL.createObjectURL(optimizedBlob)
      updateItem(item.id, { stage: STAGE.DONE, resultUrl, resultBlob: optimizedBlob })
    } catch (err) {
      console.error(err)
      updateItem(item.id, { stage: STAGE.ERROR, error: err.message })
    }
  }, [updateItem])

  const handleProcess = useCallback(async () => {
    if (processingRef.current) return
    // Split on any whitespace including non-breaking spaces (\u00A0), then keep only valid URLs
    const urls = rawInput
      .split(/[\n\r\u00A0\s]+/)
      .map(s => s.trim().replace(/[\u00A0]/g, ''))
      .filter(s => s.startsWith('http://') || s.startsWith('https://'))
    if (!urls.length) return

    const newItems = urls.map(createItem)
    setItems(newItems)
    processingRef.current = true
    setIsProcessing(true)

    const queue = [...newItems]
    const CONCURRENCY = 1

    async function worker() {
      while (queue.length > 0) {
        const item = queue.shift()
        await processItem(item)
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
    processingRef.current = false
    setIsProcessing(false)
  }, [rawInput, processItem])

  // Auto-download zip when all done
  const prevProcessingRef = useRef(false)
  useEffect(() => {
    if (prevProcessingRef.current && !isProcessing && items.length > 0) {
      const doneItems = items.filter(it => it.stage === STAGE.DONE)
      if (doneItems.length > 0) triggerZipDownload(doneItems)
    }
    prevProcessingRef.current = isProcessing
  }, [isProcessing, items])

  const triggerZipDownload = async (doneItems) => {
    const zip = new JSZip()
    for (const item of doneItems) {
      const buf = await item.resultBlob.arrayBuffer()
      zip.file(`${item.label}_nobg.png`, buf)
    }
    const blob = await zip.generateAsync({ type: 'blob' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'removed-backgrounds.zip'
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleDownloadZip = useCallback(async () => {
    const doneItems = items.filter(it => it.stage === STAGE.DONE)
    if (doneItems.length) triggerZipDownload(doneItems)
  }, [items])

  const handleReset = useCallback(() => {
    setItems([])
    setRawInput('')
    setSelected(null)
    processingRef.current = false
  }, [])

  const doneCount = items.filter(it => it.stage === STAGE.DONE).length
  const errorCount = items.filter(it => it.stage === STAGE.ERROR).length
  const activeCount = items.filter(it => ACTIVE_STAGES.has(it.stage)).length
  const urlCount = rawInput
    .split(/[\n\r\u00A0\s]+/)
    .map(s => s.trim().replace(/[\u00A0]/g, ''))
    .filter(s => s.startsWith('http://') || s.startsWith('https://')).length

  const showResults = items.length > 0

  return (
    <div className={styles.layout}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <span className={styles.logo}>Bulk Background Remover</span>
          <div className={styles.headerMeta}>
            <span className={styles.headerPill}>Runs in your browser</span>
          </div>
        </div>
      </header>

      <main className={styles.main}>
        {!showResults ? (
          <div className={styles.inputSection}>
            <label className={styles.inputLabel} htmlFor="url-input">
              Paste image URLs — separated by spaces or new lines
            </label>
            <textarea
              id="url-input"
              className={styles.textarea}
              value={rawInput}
              onChange={e => setRawInput(e.target.value)}
              placeholder={`https://example.com/photo1.jpg https://example.com/photo2.png\nhttps://example.com/photo3.webp https://example.com/photo4.jpg`}
              spellCheck={false}
              rows={10}
            />
            <div className={styles.inputFooter}>
              <span className={styles.urlCount}>
                {urlCount > 0 ? `${urlCount} URL${urlCount !== 1 ? 's' : ''}` : ''}
              </span>
              <button
                className={styles.primaryBtn}
                onClick={handleProcess}
                disabled={urlCount === 0}
              >
                Remove backgrounds
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className={styles.toolbar}>
              <div className={styles.toolbarLeft}>
                <span className={styles.count}>
                  {items.length} image{items.length !== 1 ? 's' : ''}
                  {activeCount > 0 && ` · ${activeCount} processing`}
                  {doneCount > 0 && ` · ${doneCount} done`}
                  {errorCount > 0 && ` · ${errorCount} failed`}
                </span>
                {!isProcessing && (
                  <button className={styles.linkBtn} onClick={handleReset}>
                    Start over
                  </button>
                )}
              </div>
              <div className={styles.toolbarRight}>
                {doneCount > 0 && (
                  <button className={styles.secondaryBtn} onClick={handleDownloadZip}>
                    Download ZIP ({doneCount})
                  </button>
                )}
              </div>
            </div>

            <div className={styles.itemList}>
              {items.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onClick={() => item.stage === STAGE.DONE && setSelected(item)}
                />
              ))}
            </div>
          </>
        )}
      </main>

      {selected && (
        <Lightbox item={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  )
}

function ItemRow({ item, onClick }) {
  const isActive = ACTIVE_STAGES.has(item.stage)
  const isDone = item.stage === STAGE.DONE
  const isError = item.stage === STAGE.ERROR

  return (
    <div
      className={`${styles.itemRow} ${isDone ? styles.itemRowDone : ''} ${isError ? styles.itemRowError : ''}`}
      onClick={isDone ? onClick : undefined}
      title={isDone ? 'Click to preview' : undefined}
    >
      <div className={styles.itemThumb}>
        <CheckerBg />
        {(item.originalUrl || item.resultUrl) && (
          <img
            src={item.resultUrl || item.originalUrl}
            alt=""
            className={styles.itemThumbImg}
          />
        )}
        {!item.originalUrl && !isError && (
          <div className={styles.itemThumbPlaceholder} />
        )}
      </div>

      <div className={styles.itemMeta}>
        <span className={styles.itemLabel} title={item.url}>{item.label}</span>
        <a className={styles.itemUrl} href={item.url} target="_blank" rel="noopener noreferrer" title={item.url} onClick={e => e.stopPropagation()}>{item.url}</a>
      </div>

      <div className={styles.itemStatus}>
        {isActive && <Spinner />}
        <StatusBadge stage={item.stage} />
        {isError && item.error && (
          <span className={styles.errorText}>{item.error}</span>
        )}
      </div>

      {isDone && (
        <a
          href={item.resultUrl}
          download={`${item.label}_nobg.png`}
          className={styles.downloadLink}
          onClick={e => e.stopPropagation()}
          title="Download PNG"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/>
            <line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
        </a>
      )}
    </div>
  )
}

function StatusBadge({ stage }) {
  return (
    <span className={`${styles.badge} ${styles[`badge_${stage}`]}`}>
      {STAGE_LABEL[stage]}
    </span>
  )
}

function CheckerBg() {
  return <div className={styles.checker} aria-hidden="true" />
}

function Spinner() {
  return <div className={styles.spinner} />
}

function Lightbox({ item, onClose }) {
  return (
    <div className={styles.lightboxBackdrop} onClick={onClose}>
      <div className={styles.lightbox} onClick={e => e.stopPropagation()}>
        <div className={styles.lightboxHeader}>
          <span className={styles.lightboxName}>{item.label}</span>
          <div className={styles.lightboxActions}>
            <a
              href={item.resultUrl}
              download={`${item.label}_nobg.png`}
              className={styles.primaryBtn}
            >
              Download PNG
            </a>
            <button className={styles.closeBtn} onClick={onClose}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
        </div>
        <div className={styles.lightboxBody}>
          <div className={styles.lightboxPane}>
            <p className={styles.lightboxLabel}>Original</p>
            <div className={styles.lightboxImgWrap}>
              <img src={item.originalUrl} alt="original" />
            </div>
          </div>
          <div className={styles.lightboxPane}>
            <p className={styles.lightboxLabel}>Result</p>
            <div className={`${styles.lightboxImgWrap} ${styles.lightboxImgWrapChecker}`}>
              <img src={item.resultUrl} alt="result" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
