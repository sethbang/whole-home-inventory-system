import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'coverage', 'certs'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // react-hooks v7 promotes this React Compiler rule to an error. Every
      // current hit is a legitimate sync with an external system (a polled
      // job settling, camera start, auth bootstrap), so keep it visible as
      // a warning until those move to callbacks (e.g. a useJobPoll
      // onSettled option) rather than effects.
      'react-hooks/set-state-in-effect': 'warn',
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      // A <button> without a type is a submit button. Inside a form that
      // silently submits it: the camera dialogs' "Take Photo" and close
      // buttons used to save the item. Always say which one you mean.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "JSXOpeningElement[name.name='button']:not(:has(JSXAttribute[name.name='type']))",
          message:
            'Give every <button> an explicit type ("button" or "submit"); the default is submit.',
        },
      ],
    },
  },
)
