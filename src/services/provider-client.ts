export interface ProviderCharge {
  id: string
  status: string
}

export interface ProviderRefund {
  id: string
  status: string
}

export interface ProviderClient {
  createCharge(input: { amount: number; currency: string; reference: string }): Promise<ProviderCharge>
  createRefund(input: { charge: string; amount: number; reference: string }): Promise<ProviderRefund>
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export function createProviderClient(baseUrl: string, apiKey: string): ProviderClient {
  async function post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      throw new ProviderError(`provider ${path} failed: ${res.status}`, res.status)
    }
    return (await res.json()) as T
  }

  return {
    createCharge: (input) => post<ProviderCharge>('/v1/charges', input),
    createRefund: (input) => post<ProviderRefund>('/v1/refunds', input),
  }
}
