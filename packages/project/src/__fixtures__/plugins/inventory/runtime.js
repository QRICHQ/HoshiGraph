export default {
  id: 'inventory',
  setup(api) {
    api.fn('give', { ...{ minArgs: 1, maxArgs: 1, effect: 'write' }, call() {} })
    api.fn('take', { ...{ minArgs: 1, maxArgs: 1, effect: 'write' }, call() {} })
    api.fn('has', { ...{ minArgs: 1, maxArgs: 1 }, call() {} })
  },
}
