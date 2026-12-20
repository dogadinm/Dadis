import babelParser from "@babel/eslint-parser";
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import { layers } from "./eslint-layers.js";

const adapterGlobals = [
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "fetch",
  "WebSocket",
  "XMLHttpRequest",
];

export default defineConfig(
  {
    files: ["{src,design}/**/*.{ts,tsx}", "vite.config.ts"],
    extends: [js.configs.recommended, reactHooks.configs.flat.recommended],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ["typescript"] },
        },
      },
    },
    rules: {
      // Let TypeScript check names and unused declarations, including type-only references.
      "no-undef": "off",
      "no-unused-vars": "off",
    },
  },
  {
    files: ["{src,design}/**/*.tsx"],
    languageOptions: {
      parserOptions: {
        babelOptions: { parserOpts: { plugins: ["typescript", "jsx"] } },
      },
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}"],
    plugins: { dadis: { rules: { layers } } },
    rules: { "dadis/layers": "error" },
  },
  {
    files: ["src/{app,features,shared}/**/*.{ts,tsx}"],
    ignores: ["src/features/voice/engine/**", "src/**/*.test.{ts,tsx}"],
    languageOptions: { globals: { window: "readonly" } },
    rules: {
      "no-restricted-globals": ["error", { globals: adapterGlobals, checkGlobalObject: true }],
    },
  },
  {
    files: ["src/voice/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          globals: [
            ...adapterGlobals,
            "window",
            "document",
            "navigator",
            "Audio",
            "MediaStream",
            "RTCPeerConnection",
            "require",
          ],
          checkGlobalObject: true,
        },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "JSXElement, JSXFragment", message: "Keep JSX in the UI." },
      ],
    },
  },
);
