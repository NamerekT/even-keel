#!/usr/bin/env node
import { ekSecret } from './exec-run.js'

process.exitCode = await ekSecret(process.argv.slice(2), { env: process.env, stdout: process.stdout, stderr: process.stderr })
