#!/usr/bin/env node
/** Command-line entry point and version reporting. */
import { RUNTIME_VERSION } from '@hoshigraph/core'
import { LANGUAGE_VERSION } from '@hoshigraph/script'
import { cac } from 'cac'

const cli = cac('hoshi')

cli.version(`${RUNTIME_VERSION} (.hoshi ${LANGUAGE_VERSION})`)
cli.help()
cli.parse()
