import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Poppins", "Inter", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["Space Grotesk", "Poppins", "ui-sans-serif", "system-ui", "sans-serif"],
        // Wide geometric caps for public-page headings
        wide: ["Michroma", "Orbitron", "Space Grotesk", "ui-sans-serif", "sans-serif"],
      },
      spacing: {
        "4.5": "1.125rem",
      },
      colors: {
        // ── Semantic surface tokens (backed by CSS variables in index.css) ──────
        canvas:    "rgb(var(--canvas)    / <alpha-value>)",  // #0B1120 app bg
        surface:   "rgb(var(--surface)   / <alpha-value>)",  // #111A2E panels
        "surface-2":"rgb(var(--surface-2)/ <alpha-value>)",  // #16203A elevated
        hairline:  "rgb(var(--hairline)  / <alpha-value>)",  // #223049 borders
        content:   "rgb(var(--content)   / <alpha-value>)",  // #E8EEF7 primary text
        muted:     "rgb(var(--muted)     / <alpha-value>)",  // #8A9BB5 secondary text

        // ── Brand: sky/royal blue (header gradient, CTAs, accents) ───────────────
        brand: {
          50:  "#eef6fe",
          100: "#d9eafc",
          200: "#bcdafa",
          300: "#8ec2f6",
          400: "#5aa6f0",  // bright blue — highlights / active rings
          500: "#3d8ee6",  // main brand blue
          600: "#2f74cc",  // primary CTA buttons
          700: "#285ea6",  // hover state
          800: "#254f86",
          900: "#23446e",
          950: "#172b48",
        },

        // ── Action colours for the member area (Deposit / Withdraw / Password-style) ─
        action: {
          green:  "#3f9b55",
          "green-to": "#5cb46f",
          indigo: "#5560cf",
          "indigo-to": "#7380e0",
          orange: "#d4782a",
          "orange-to": "#e8954a",
        },

        // ── Navy: Skygolds dark navy (from the S in the logo) ─────────────────────
        navy: {
          400: "#4a7fe8",
          500: "#2e5bc4",
          600: "#1e3b9e",
          700: "#162d80",
          800: "#101f60",
          900: "#0a1440",
          950: "#060d28",
        },

        // ── Gold: logo orange→gold ribbon palette ─────────────────────────────
        gold: {
          50:      "#fffbeb",
          100:     "#fef3c7",
          200:     "#fde68a",
          300:     "#fcd34d",
          400:     "#fbbf24",
          500:     "#f59e0b",
          DEFAULT: "#f59e0b",
          600:     "#e8890b",  // logo gold
          700:     "#d97706",
          800:     "#b45309",
          900:     "#92400e",
        },

        // ── Silver: cool slate tones ──────────────────────────────────────────
        silver: {
          50:      "#f8fafc",
          100:     "#f1f5f9",
          200:     "#e2e8f0",
          300:     "#cbd5e1",
          400:     "#94a3b8",
          500:     "#64748b",
          DEFAULT: "#64748b",
          600:     "#475569",
          700:     "#334155",
          800:     "#1e293b",
          900:     "#0f172a",
        },
      },
      borderRadius: {
        lg:  "0.5rem",
        xl:  "0.75rem",
        "2xl": "1rem",
        "3xl": "1.5rem",
      },
      boxShadow: {
        // Dark-mode-tuned card shadows
        card:       "0 1px 3px 0 rgb(0 0 0 / 0.35), 0 1px 2px -1px rgb(0 0 0 / 0.25)",
        "card-hover":"0 4px 16px 0 rgb(0 0 0 / 0.45), 0 2px 8px -2px rgb(0 0 0 / 0.35)",
        dropdown:   "0 10px 24px -4px rgb(0 0 0 / 0.55), 0 4px 8px -4px rgb(0 0 0 / 0.35)",
        // Glow effects for CTAs and active states — teal from logo Z
        glow:        "0 0 0 1px rgb(61 142 230 / 0.28), 0 8px 32px -8px rgb(61 142 230 / 0.50)",
        "glow-navy": "0 0 0 1px rgb(46 91 196 / 0.25), 0 8px 30px -8px rgb(46 91 196 / 0.45)",
        "glow-gold": "0 0 0 1px rgb(245 158 11 / 0.25), 0 8px 30px -8px rgb(245 158 11 / 0.50)",
        "glow-green":"0 0 0 1px rgb(34 197 94  / 0.20), 0 8px 24px -8px rgb(34 197 94  / 0.35)",
      },
      backgroundImage: {
        "brand-gradient": "linear-gradient(135deg, #2f74cc 0%, #3d8ee6 55%, #5aa6f0 100%)",
        // Public header bar: deep → sky blue, top to bottom
        "header-gradient": "linear-gradient(180deg, #2b6cc0 0%, #4a92e2 60%, #5aa6f0 100%)",
        "deposit-gradient":  "linear-gradient(135deg, #3f9b55 0%, #5cb46f 100%)",
        "withdraw-gradient": "linear-gradient(135deg, #5560cf 0%, #7380e0 100%)",
        "warning-gradient":  "linear-gradient(135deg, #d4782a 0%, #e8954a 100%)",
        "gold-gradient":  "linear-gradient(135deg, #e8890b 0%, #fbbf24 100%)",
        // Auth-page backdrop: blue top-glow + subtle navy corner
        "hero-mesh":
          "radial-gradient(ellipse 80% 55% at 50% -10%, rgba(61,142,230,0.16) 0%, transparent 70%), " +
          "radial-gradient(ellipse 55% 45% at 15% 90%, rgba(30,59,158,0.14) 0%, transparent 65%)",
      },
      keyframes: {
        "fade-in": {
          "0%":   { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "slide-up": {
          "0%":   { opacity: "0", transform: "translateY(12px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        shimmer: {
          "0%":   { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        "gradient-pan": {
          "0%, 100%": { backgroundPosition: "0% 50%" },
          "50%":      { backgroundPosition: "100% 50%" },
        },
      },
      animation: {
        "fade-in":     "fade-in 0.3s ease-out",
        "slide-up":    "slide-up 0.4s ease-out",
        shimmer:       "shimmer 2s linear infinite",
        "gradient-pan":"gradient-pan 8s ease infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
