module.exports = {
  presets: [require("nativewind/preset")],
  content: ["./App.tsx", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        night: "#FFFFFF",
        brand: "#7939E9",
        orange: "#E67B19",
        pink: "#FF3D81",
        purple: "#7939E9",
        blue: "#2873D7",
        teal: "#008B72",
        success: "#008B72",
        magenta: "#FF3D81",
        surface: "#F2F2F5",
        ink: "#111827",
        muted: "#858B99",
        "nav-muted": "#858B99",
        label: "#111827",
        border: "#E5E7EB",
        danger: "#DC2626",
        warning: "#E67B19",
        card: "#FFFFFF",
        hero: "#F2F2F5",
        disabled: "#E5E7EB",
        "disabled-text": "#858B99",
        verified: "#ECFDF5",
        "verified-text": "#047857"
      },
      fontFamily: {
        sans: [
          "Inter_400Regular",
          "Inter_500Medium",
          "Inter_600SemiBold",
          "Inter_700Bold",
          "Inter_800ExtraBold",
          "system-ui",
          "sans-serif"
        ]
      },
      borderRadius: {
        "4xl": "1.25rem",
        "5xl": "1.5rem"
      }
    }
  },
  plugins: []
};
