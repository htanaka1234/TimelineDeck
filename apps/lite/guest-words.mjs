// The host installs the matcher before sending the first config with word rules.
export const RE2JS = {
  get CASE_INSENSITIVE() {
    return globalThis.__liteWordEngine.CASE_INSENSITIVE
  },
  compile(...args) {
    return globalThis.__liteWordEngine.compile(...args)
  },
}
