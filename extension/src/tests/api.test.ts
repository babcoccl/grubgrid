import { ApiError, apiFetch } from '../api'

const settings = { apiBaseUrl: 'https://api.suppergrid.com/', token: 'sgc_testtoken' }

function mockFetch(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('extension API client', () => {
  it('injects the companion bearer token and JSON body', async () => {
    const fetchMock = mockFetch(new Response('{"ok":true}', { status: 200 }))
    await expect(
      apiFetch<{ ok: boolean }>(settings, '/api/v1/auth/me', {
        method: 'POST',
        body: { hello: 'world' },
      }),
    ).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.suppergrid.com/api/v1/auth/me',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer sgc_testtoken',
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify({ hello: 'world' }),
      }),
    )
  })

  it('propagates clean FastAPI detail errors', async () => {
    mockFetch(new Response(JSON.stringify({ detail: 'Not authenticated' }), { status: 401 }))
    const promise = apiFetch(settings, '/api/v1/auth/me')
    await expect(promise).rejects.toMatchObject({
      name: 'ApiError',
      message: 'Not authenticated',
      status: 401,
    } satisfies Partial<ApiError>)
  })

  it('falls back to a status error for non-JSON failures', async () => {
    mockFetch(new Response('bad gateway', { status: 502 }))
    await expect(apiFetch(settings, '/api/v1/auth/me')).rejects.toThrow(
      'SupperGrid API error (502)',
    )
  })
})
