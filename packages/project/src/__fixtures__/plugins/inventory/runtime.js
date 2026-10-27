export default {
  id: 'inventory',
  setup(api) {
    api.fn('give', { ...{ minArgs: 1, maxArgs: 1 }, call() {} })
    api.fn('take', { ...{ minArgs: 1, maxArgs: 1 }, call() {} })
    api.fn('has', { ...{ minArgs: 1, maxArgs: 1 }, call() {} })
  },
}
