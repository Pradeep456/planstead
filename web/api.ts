import { useCallback, useEffect, useRef, useState } from 'react'
import type { SalesCollection, Workspace } from '../shared.ts'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export const rootFor = (demo: boolean) => demo ? '/demo' : ''

export async function uploadPdf(community: string, file: File) {
  const ticket = await api<{ uploadUrl: string | null; uploadId?: string }>(
    community + '/uploads', { size: file.size, versioned: true })
  if (!ticket.uploadUrl) return file
  const response = await fetch(ticket.uploadUrl, {
    method: 'PUT', credentials: 'omit', headers: { 'Content-Type': 'application/pdf' }, body: file
  })
  if (!response.ok) throw new Error('The PDF upload failed. Please try again.')
  const { version } = await response.json()
  return { uploadId: ticket.uploadId, version }
}

export async function api<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const pdf = body instanceof File
  const response = await fetch('/api' + path, {
    method, headers: {
      'X-Planstead': '1',
      ...(body === undefined ? {} : { 'Content-Type': pdf ? 'application/pdf' : 'application/json' })
    },
    body: pdf ? body : JSON.stringify(body)
  })
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The service is unavailable. Check the connection and try again.')
  }
  const data = await response.json()
  if (!response.ok) throw new ApiError(data.error, response.status)
  return data
}

export function useAction() {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(action: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.')
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  return { busy, error, run, clear: () => setError('') }
}

function useAccountView<T>(demo: boolean, query: string) {
  const { run, error } = useAction()
  const [data, setData] = useState<T>()
  const load = useCallback(async () => {
    try {
      const fresh = await (demo ? api<T>('/demo/start' + query, {}) : api<T>('/workspace' + query))
      setData(fresh)
      return fresh
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        window.location.replace('/signin')
        return
      }
      throw err
    }
  }, [demo, query])
  useEffect(() => { void run(load) }, [load])
  return { data, error, load }
}

export function useWorkspace(demo: boolean) {
  return useAccountView<Workspace>(demo, '')
}

export function useSalesFloor(demo: boolean, id?: string) {
  const query = '?view=showroom' + (id ? '&community=' + encodeURIComponent(id) : '')
  return useAccountView<SalesCollection>(demo, query)
}
