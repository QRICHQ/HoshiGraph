/** Regression tests for workspace package contracts. */
import { LANGUAGE_VERSION } from '@hoshigraph/script'
import { describe, expect, it } from 'vitest'
import { SUPPORTED_LANGUAGE_VERSION } from './index'

describe('workspace wiring', () => {
  it('resolves @hoshigraph/script from source', () => {
    expect(SUPPORTED_LANGUAGE_VERSION).toBe(LANGUAGE_VERSION)
  })
})
