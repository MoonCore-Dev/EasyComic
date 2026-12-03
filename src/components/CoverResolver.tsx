import { useEffect, useState, type ReactNode } from 'react'
import type { Comic } from '../types/comic'

/**
 * 全局内存封面缓存（LRU）。
 * 漫画导入后只存磁盘路径 coverPath，返回书库时重新挂载 CoverResolver 需要异步读取封面，
 * 期间会闪现首字母占位。用内存缓存保存最近解析出的 dataUrl，切换回来时即可同步显示，
 * 避免"先闪首字母再出封面"的视觉抖动。
 */
const coverCache = new Map<string, string>()
const MAX_COVER_CACHE = 200

// ── 封面解析计时（仅开发模式输出，用于定位"书库空白很久"）──
const coverT0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
let coverDoneCount = 0
function coverLog(label: string, id: string) {
  if (import.meta.env.DEV) {
    coverDoneCount++
    console.log(`[EasyComic][cover] #${coverDoneCount} +${Math.round(performance.now() - coverT0)}ms ${label} ${id}`)
  }
}

/** 本次会话内封面自愈失败的书：避免每次进书库都重复 openComic（如 TIFF） */
const coverSelfHealFailed = new Set<string>()
/** 自愈进行中的去重：StrictMode 双跑 / 同一本书多处渲染只发起一次 load */
const coverSelfHealInFlight = new Map<string, Promise<string | null>>()
/** 磁盘封面读取去重：同一本书被书架/搜索/背景同时渲染时只发一次 IPC */
const coverDiskInFlight = new Map<string, Promise<string | null>>()


export function readCoverCache(id: string): string | undefined {
  const hit = coverCache.get(id)
  if (hit !== undefined) {
    // LRU：命中后移到末尾
    coverCache.delete(id)
    coverCache.set(id, hit)
  }
  return hit
}

export function writeCoverCache(id: string, dataUrl: string) {
  if (coverCache.has(id)) coverCache.delete(id)
  coverCache.set(id, dataUrl)
  while (coverCache.size > MAX_COVER_CACHE) {
    const first = coverCache.keys().next().value
    if (first !== undefined) coverCache.delete(first)
  }
}

/** 让外部在删除/更换封面时清缓存 */
export function invalidateCoverCache(id?: string) {
  if (id) {
    coverCache.delete(id)
    coverDiskInFlight.delete(id)
  } else {
    coverCache.clear()
    coverDiskInFlight.clear()
  }
}

/** 读取磁盘封面（共享缓存 + 并发去重），失败返回 null 由调用方继续兜底。 */
export async function getCoverDataUrl(api: any, id: string, coverPath: string): Promise<string | null> {
  const cached = readCoverCache(id)
  if (cached) return cached
  const existing = coverDiskInFlight.get(id)
  if (existing) return existing
  const pending = (async () => {
    try {
      const dataUrl = await api.getCover(coverPath)
      if (dataUrl) writeCoverCache(id, dataUrl)
      return (dataUrl as string) ?? null
    } catch {
      return null
    } finally {
      coverDiskInFlight.delete(id)
    }
  })()
  coverDiskInFlight.set(id, pending)
  return pending
}

/**
 * 把首图 dataUrl 缩成最长边 ≤ maxSize 的 JPEG 缩略图 dataUrl（renderer 端，用 canvas）。
 * 与 useComicLibrary 内的 makeThumbnail 逻辑一致，这里内联以便 CoverResolver 自愈时独立使用。
 */
async function makeThumb(dataUrl: string, maxSize = 480): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    let settled = false
    // 兜底超时：不支持的图片格式（如 TIFF）某些情况下 onerror 不触发，避免 Promise 永久挂起
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('缩略图解码超时'))
    }, 8000)
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      fn()
    }
    img.onload = () => finish(() => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height))
      const w = Math.max(1, Math.round(img.width * scale))
      const h = Math.max(1, Math.round(img.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('无法创建 canvas 上下文'))
        return
      }
      ctx.drawImage(img, 0, 0, w, h)
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.82))
      } catch (e) {
        reject(e)
      }
    })
    img.onerror = () => finish(() => reject(new Error('缩略图解码失败')))
    img.src = dataUrl
  })
}

/**
 * CoverResolver —— 把漫画封面解析为可直接用于 <img src> 或 backgroundImage 的 dataUrl。
 *
 * 解析顺序：
 *   1. 新版封面缓存在磁盘（comic.coverPath）→ 通过 getCover IPC 读取；
 *   2. 旧版 / 演示漫画的 comic.coverDataUrl 兜底；
 *   3. 【自愈】若两者都没有（例如导入时缩略图生成失败、磁盘缓存丢失），则从漫画源文件
 *      load 首图，先以原图显示，再尝试生成磁盘缩略图并通过事件持久化 coverPath。
 *      这样即使导入阶段封面生成失败，打开书库也能自动恢复，且不把大图写进 comics.json。
 */
export function CoverResolver({
  comic,
  children
}: {
  comic: Comic
  children: (src: string | null) => ReactNode
}) {
  // 初始值：coverDataUrl > 内存缓存 > null。
  // 内存缓存让从其他界面返回书库/最近阅读时，能立即显示上次解析好的封面，避免首字母闪烁。
  const [src, setSrc] = useState<string | null>(
    comic.coverDataUrl ?? readCoverCache(comic.id) ?? null
  )

  useEffect(() => {
    let cancelled = false
    // 同步先用 coverDataUrl 占位/显示，保证首屏不闪现首字母
    if (comic.coverDataUrl) {
      setSrc(comic.coverDataUrl)
    }

    const resolve = async () => {
      const api = (window as any).electronAPI?.comic
      // 0) 内存缓存命中：直接使用，避免重复 IPC（重渲染/重挂载时不再产生请求）
      const cached = readCoverCache(comic.id)
      if (!cancelled && cached) {
        setSrc(cached)
        coverLog('memory', comic.id)
        return
      }
      // 1) 优先磁盘缓存
      if (comic.coverPath && api?.getCover) {
        try {
          const dataUrl = await getCoverDataUrl(api, comic.id, comic.coverPath)
          if (!cancelled && dataUrl) {
            setSrc(dataUrl)
            coverLog('disk', comic.id)
            return
          }
        } catch {
          // 读取失败 → 继续兜底
        }
      }
      // 2) 旧版 / 演示兜底
      if (!cancelled && comic.coverDataUrl) {
        writeCoverCache(comic.id, comic.coverDataUrl)
        setSrc(comic.coverDataUrl)
        coverLog('legacy', comic.id)
        return
      }
      // 3) 自愈：从源文件恢复（失败后本会话不再重试，避免反复 openComic）
      if (!cancelled && comic.sourcePath && api?.load && !coverSelfHealFailed.has(comic.id)) {
        try {
          let pending = coverSelfHealInFlight.get(comic.id)
          if (!pending) {
            pending = (async () => {
              const result = await api.load(comic.sourcePath as string)
              // 懒加载架构下 LoadComicResult 不再返回 pages，首图由 firstPage 提供
              return result?.firstPage?.dataUrl ?? null
            })()
            coverSelfHealInFlight.set(comic.id, pending)
            void pending.then(
              () => coverSelfHealInFlight.delete(comic.id),
              () => coverSelfHealInFlight.delete(comic.id)
            )
          }
          const first = await pending
          if (!cancelled && first) {
            // 立即显示原图，保证封面可见
            writeCoverCache(comic.id, first)
            setSrc(first)
            coverLog('self-heal firstPage', comic.id)
            // 尝试生成磁盘缩略图缓存
            try {
              const thumb = await makeThumb(first)
              const cp = await api.saveCover({ id: comic.id, dataUrl: thumb })
              if (cp && !cancelled) {
                window.dispatchEvent(
                  new CustomEvent('easycomic:cover-recovered', {
                    detail: { id: comic.id, coverPath: cp }
                  })
                )
                const d = await api.getCover(cp)
                if (d) {
                  writeCoverCache(comic.id, d)
                  setSrc(d)
                }
                coverLog('self-heal saved', comic.id)
              }
            } catch (e) {
              coverSelfHealFailed.add(comic.id)
              console.warn('[EasyComic] 封面自愈缩略图生成失败（已用原图兜底）:', (e as Error)?.message ?? e)
            }
          } else {
            coverSelfHealFailed.add(comic.id)
            coverLog('self-heal no firstPage', comic.id)
          }
        } catch (e) {
          coverSelfHealFailed.add(comic.id)
          console.warn('[EasyComic] 封面自愈加载源失败:', (e as Error)?.message ?? e)
        }
      }
    }

    resolve()
    return () => {
      cancelled = true
    }
  }, [comic.coverPath, comic.coverDataUrl, comic.sourcePath, comic.id])

  return <>{children(src)}</>
}
