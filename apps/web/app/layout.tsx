import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'KSBONE Home | Back-office',
  description: 'Back-office operasional KSBONE Home',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
