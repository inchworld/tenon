import type { Entry } from './index'
export function read(_cold: boolean): Entry {
  const query: Record<string, string> = Object.create(null)
  if (typeof window !== 'undefined')
    new URLSearchParams(window.location.search).forEach((v, k) => {
      query[k] = v
    })
  return { query }
}
export function listen(_cb: (entry: Entry) => void) {
  return () => {}
}
