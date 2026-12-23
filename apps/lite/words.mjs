import { RE2JS } from 're2js'

// Only the matcher is shared with the guest. Rules stay in the normal config message.
Object.defineProperty(globalThis, '__liteWordEngine', {
  value: Object.freeze({
    CASE_INSENSITIVE: RE2JS.CASE_INSENSITIVE,
    compile: RE2JS.compile.bind(RE2JS),
  }),
})
