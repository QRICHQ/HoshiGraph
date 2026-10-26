#!/usr/bin/env node
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { LANGUAGE_VERSION } from '@hoshigraph/script'
import { cac } from 'cac'

const cli = cac('hoshi')

cli.version(`${RUNTIME_VERSION} (.hoshi ${LANGUAGE_VERSION})`)
cli.help()
cli.parse()
