import type { Metadata } from 'next';
import WebStream from '../../stream/web-stream';
import '../../stream/stream.css';

export const metadata: Metadata = {
  title: 'Stream · Orbit Media',
  referrer: 'same-origin',
};

export default function StreamPage() {
  return <WebStream />;
}
