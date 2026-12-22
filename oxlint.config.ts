import base from '@astrale-os/ox/lint'

export default {
  extends: [base],
  rules: {
    'no-console': 'off',
  },
  ignorePatterns: ['templates/**/*'],
}
