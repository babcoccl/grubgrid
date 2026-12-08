import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  { languageOptions: { globals: { ...globals.browser, chrome: 'readonly' } } },
  {
    rules: {
      // Extension panels legitimately load chrome.storage/tabs/API state in effects.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
)
