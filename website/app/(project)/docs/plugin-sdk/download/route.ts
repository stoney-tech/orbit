/// <reference types="vite/client" />

import guide from '@/docs/orbit-plugin-sdk.md?raw';

export function GET() {
  return new Response(guide,{headers:{
    'Content-Type':'text/markdown; charset=utf-8',
    'Content-Disposition':'attachment; filename="orbit-plugin-sdk.md"',
    'X-Content-Type-Options':'nosniff',
  }});
}
