type NumberParseResult = { ok: true; value: number | null } | { ok: false; error: string }

const quantityError = (allowZero: boolean) =>
  `Enter a ${allowZero ? 'non-negative' : 'positive'} quantity with at most two decimals (fractions like 3/4 are OK).`

function parseQuantityValue(trimmed: string, allowFractions: boolean): number | null {
  if (allowFractions) {
    const mixed = trimmed.match(/^(\d+(?:\.\d+)?)\s+(\d+)\/(\d+)$/)
    if (mixed) {
      const denominator = Number(mixed[3])
      return denominator === 0 ? null : Number(mixed[1]) + Number(mixed[2]) / denominator
    }
    const fraction = trimmed.match(/^(\d+(?:\.\d+)?)\/(\d+)$/)
    if (fraction) {
      const denominator = Number(fraction[2])
      return denominator === 0 ? null : Number(fraction[1]) / denominator
    }
  }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) return null
  const numeric = Number(trimmed)
  return Number.isFinite(numeric) ? numeric : null
}

export function parseOptionalWholeMinutes(
  raw: string,
  { min = 0, max = 1440 }: { min?: number; max?: number } = {},
): NumberParseResult {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: `Enter whole minutes (${min}–${max}).` }
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return { ok: false, error: `Enter whole minutes (${min}–${max}).` }
  }
  return { ok: true, value }
}

export function parseOptionalQuantity(
  raw: string,
  { allowFractions = false, allowZero = false }: { allowFractions?: boolean; allowZero?: boolean } = {},
): NumberParseResult {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  const value = parseQuantityValue(trimmed, allowFractions)
  if (value === null || value < 0 || (!allowZero && value === 0)) {
    return { ok: false, error: quantityError(allowZero) }
  }
  const cents = value * 100
  if (Math.abs(cents - Math.round(cents)) > 1e-9) {
    return { ok: false, error: quantityError(allowZero) }
  }
  return { ok: true, value: Math.round(cents) / 100 }
}
