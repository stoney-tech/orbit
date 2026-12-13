import type { Metadata } from 'next';
import WebStream from './web-stream';
import './stream.css';

export const metadata: Metadata = {
  title: 'Stream · Orbit Media',
  referrer: 'no-referrer',
};

export default function StreamPage() {
  return <WebStream />;
}
