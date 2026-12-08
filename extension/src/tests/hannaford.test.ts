import { hannafordSearchUrl, isHannafordProductUrl } from '../extractors/hannaford'

describe('Hannaford helpers', () => {
  it('recognizes Hannaford product URLs', () => {
    expect(isHannafordProductUrl('https://www.hannaford.com/product/12345/milk')).toBe(true)
    expect(isHannafordProductUrl('https://hannaford.com/product/abc')).toBe(true)
  })

  it('rejects non-product and non-Hannaford pages', () => {
    expect(isHannafordProductUrl('https://www.hannaford.com/search?keyword=milk')).toBe(false)
    expect(isHannafordProductUrl('https://www.example.com/product/12345/milk')).toBe(false)
    expect(isHannafordProductUrl('not a url')).toBe(false)
    expect(isHannafordProductUrl(null)).toBe(false)
  })

  it('builds properly encoded search links', () => {
    expect(hannafordSearchUrl('Ground beef 80/20')).toBe(
      'https://www.hannaford.com/search?keyword=Ground+beef+80%2F20',
    )
    expect(hannafordSearchUrl('mac & cheese')).toBe(
      'https://www.hannaford.com/search?keyword=mac+%26+cheese',
    )
  })
})
