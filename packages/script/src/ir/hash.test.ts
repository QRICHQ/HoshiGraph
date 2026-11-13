import { expect, it } from 'vitest'
import { canonicalJson, fnv1a64 } from '../index'

function reference(text: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(text))
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  return hash.toString(16).padStart(16, '0')
}
it.each([
  '',
  'hello',
  '\0\u007f\u0080\u07ff\u0800\uffff',
  '中文😀',
  '\ud800',
  '\udfff',
  '\ud800x\udfff',
  '𐀀􏿿',
])('UTF-8 两肢 FNV-1a64 与 BigInt 参考实现逐位一致：%j', (text) => {
  expect(fnv1a64(text)).toBe(reference(text))
})
it('原录制的规范 JSON BigInt 参考测试迁入 script，多长度与字符范围输出不变', () => {
  const json = canonicalJson({
    effects: [{ spec: '中文😀', at: 0, duration: 0, fiber: 'f1', instance: 'i2' }],
    read: 1,
    diagnostic: null,
  })
  expect(fnv1a64(json)).toBe(reference(json))
  for (let length = 0; length < 256; length++) {
    const text = Array.from({ length }, (_, index) =>
      String.fromCodePoint((index * 7919 + length * 104729) % 0x110000),
    ).join('')
    expect(fnv1a64(text)).toBe(reference(text))
  }
})
