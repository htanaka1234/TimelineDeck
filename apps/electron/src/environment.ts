import { app } from 'electron'
import path from 'node:path'
import { nativeLibraries } from '@timelinedeck/platform/native'

export const nativeResources = nativeLibraries(
  path.resolve(__dirname, '..'),
  app.isPackaged ? process.resourcesPath : undefined,
)
