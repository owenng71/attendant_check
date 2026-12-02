import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        ground: "var(--ground)",
        card: "var(--card)",
        ink: { DEFAULT: "var(--ink)", 2: "var(--ink-2)" },
        line: "var(--line)",
        band: { DEFAULT: "var(--band)", deep: "var(--band-deep)" },
        valid: "var(--valid)",
        caution: "var(--caution)",
        void: "var(--void)",
        slot: "var(--slot)"
      },
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Consolas", "monospace"]
      },
      boxShadow: {
        card: "0 1px 0 var(--line), 0 6px 16px -10px rgba(20,22,26,0.25)"
      }
    }
  },
  plugins: []
};

export default config;
