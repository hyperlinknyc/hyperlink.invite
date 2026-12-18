import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'HYPERLINK · DOOR',
  robots: { index: false, follow: false },
};

export default function DoorLayout({ children }: { children: React.ReactNode }) {
  return children;
}
