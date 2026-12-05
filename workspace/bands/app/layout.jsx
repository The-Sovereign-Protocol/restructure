export const metadata = {
  title: "Bands — pm-AMM price-band markets",
  description:
    "Multi-outcome (price-band) markets on pm-AMM with Pyth settlement. Solana devnet.",
};

export const viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          background: "#0a0e14",
          color: "#e6edf3",
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
        }}
      >
        {children}
      </body>
    </html>
  );
}
