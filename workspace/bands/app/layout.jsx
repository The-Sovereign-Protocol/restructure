import "./globals.css";

export const metadata = {
  title: "Bands — price-band markets on Solana Devnet",
  description:
    "One SOL/USD reference price expressed as a binary market and an N-band AMM group, settled on-chain. Built on pm-AMM for the Solana Perps & Prediction Markets hackathon.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
